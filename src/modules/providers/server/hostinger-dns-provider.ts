import { fail, succeed, type Result } from "@/lib/result"
import { toFieldErrors } from "@/lib/zod-errors"
import type {
  Change,
  DnsChange,
  DnsDesiredState,
  DnsLookup,
  DnsRecord,
  DnsZoneDesiredState,
  HostingerDnsPolicy,
  HostingerRecordSet,
  HttpTransport,
  Provider,
  ProviderContext,
  Sleep,
} from "@/modules/providers/@types"
import {
  DEFAULT_HOSTINGER_DNS_POLICY,
  DNS_PROPAGATION_COPY,
  HOSTINGER_API_BASE_URL,
  HOSTINGER_CREDENTIAL_KEY,
  HOSTINGER_ERROR_MESSAGES,
} from "@/modules/providers/constants/hostinger"
import { diffDnsZone, toFqdn } from "@/modules/providers/server/dns-diff"
import { checkPropagation, describeAnswer } from "@/modules/providers/server/dns-propagation"
import {
  createHostingerClient,
  type HostingerClient,
} from "@/modules/providers/server/hostinger-client"
import {
  findZoneConflicts,
  normalizeRecord,
  recordSetAt,
  sameRecordSet,
  toDnsRecords,
  toZoneUpdate,
} from "@/modules/providers/server/hostinger-zone"
import { dnsChangeSchema } from "@/modules/providers/validators/dns-change-schemas"

export type HostingerDnsProviderOptions = {
  transport: HttpTransport
  lookup: DnsLookup
  sleep: Sleep
  policy?: HostingerDnsPolicy
  baseUrl?: string
}

type UpsertChange = Extract<DnsChange, { action: "create" | "update" }>
type DeleteChange = Extract<DnsChange, { action: "delete" }>

export function createHostingerDnsProvider(
  options: HostingerDnsProviderOptions,
): Provider<DnsDesiredState> {
  const policy = options.policy ?? DEFAULT_HOSTINGER_DNS_POLICY

  async function connect(context: ProviderContext): Promise<Result<HostingerClient>> {
    const token = await context.credentials.resolve(HOSTINGER_CREDENTIAL_KEY)
    if (!token.ok) {
      return token
    }
    return succeed(
      createHostingerClient({
        transport: options.transport,
        token: token.data,
        sleep: options.sleep,
        retry: policy.retry,
        baseUrl: options.baseUrl ?? HOSTINGER_API_BASE_URL,
        signal: context.signal,
      }),
    )
  }

  async function plan(desired: DnsDesiredState, context: ProviderContext) {
    if (desired.zones.length === 0) {
      return succeed([])
    }
    const client = await connect(context)
    if (!client.ok) {
      return client
    }
    const changes: Change[] = []
    for (const zone of desired.zones) {
      const planned = await planZone(client.data, zone)
      if (!planned.ok) {
        return planned
      }
      changes.push(...planned.data)
    }
    return succeed(changes)
  }

  async function planZone(
    client: HostingerClient,
    zone: DnsZoneDesiredState,
  ): Promise<Result<Change[]>> {
    const sets = await client.getZone(zone.zone)
    if (!sets.ok) {
      return sets
    }
    const desired = zone.records.map(normalizeRecord)
    const conflicts = findZoneConflicts(zone.zone, desired, sets.data)
    if (conflicts.length > 0) {
      return fail(HOSTINGER_ERROR_MESSAGES.conflicts(zone.zone, conflicts))
    }
    return succeed(diffDnsZone(zone.zone, desired, toDnsRecords(zone.zone, sets.data)))
  }

  async function apply(change: Change, context: ProviderContext): Promise<Result> {
    const parsed = dnsChangeSchema.safeParse(change)
    if (!parsed.success) {
      return fail(HOSTINGER_ERROR_MESSAGES.invalidChange(change.id), toFieldErrors(parsed.error))
    }
    const client = await connect(context)
    if (!client.ok) {
      return client
    }
    const dnsChange = parsed.data
    const sets = await client.data.getZone(dnsChange.payload.zone)
    if (!sets.ok) {
      return sets
    }
    return dnsChange.action === "delete"
      ? applyDelete(client.data, dnsChange, sets.data)
      : applyUpsert(client.data, dnsChange, sets.data, context)
  }

  async function applyUpsert(
    client: HostingerClient,
    change: UpsertChange,
    sets: HostingerRecordSet[],
    context: ProviderContext,
  ): Promise<Result> {
    const { zone } = change.payload
    const record = normalizeRecord(change.payload.record)
    const conflicts = findZoneConflicts(zone, [record], sets)
    if (conflicts.length > 0) {
      return fail(HOSTINGER_ERROR_MESSAGES.conflicts(zone, conflicts))
    }
    const remaining = diffDnsZone(zone, [record], toDnsRecords(zone, sets))
    if (remaining.length > 0) {
      const mutated = await mutateRecordSet(client, change, record, sets, remaining)
      if (!mutated.ok) {
        return mutated
      }
    }
    return confirmPropagation(zone, record, context)
  }

  async function mutateRecordSet(
    client: HostingerClient,
    change: UpsertChange,
    record: DnsRecord,
    sets: HostingerRecordSet[],
    remaining: Change[],
  ): Promise<Result> {
    const { zone } = change.payload
    const approved = change.action === "update" ? change.payload.previous : []
    const current = recordSetAt(zone, sets, record.name, record.type)
    const drifted =
      remaining.some((pending) => pending.action === "delete") ||
      !sameRecordSet(current.records, approved)
    if (drifted) {
      return fail(HOSTINGER_ERROR_MESSAGES.drifted(change.id))
    }
    const update = toZoneUpdate(record, change.action === "update")
    const validated = await client.validateZone(zone, update)
    if (!validated.ok) {
      return validated
    }
    const updated = await client.updateZone(zone, update)
    if (!updated.ok) {
      return updated
    }
    return verifyRecordSet(client, change.id, zone, record, [record])
  }

  async function applyDelete(
    client: HostingerClient,
    change: DeleteChange,
    sets: HostingerRecordSet[],
  ): Promise<Result> {
    const { zone, records } = change.payload
    const [target] = records
    if (target === undefined) {
      return fail(HOSTINGER_ERROR_MESSAGES.invalidChange(change.id))
    }
    const current = recordSetAt(zone, sets, target.name, target.type)
    if (current.records.length === 0 && !current.hasDisabled) {
      return succeed()
    }
    if (current.hasDisabled || !sameRecordSet(current.records, records)) {
      return fail(HOSTINGER_ERROR_MESSAGES.drifted(change.id))
    }
    const deleted = await client.deleteRecordSets(zone, [{ name: target.name, type: target.type }])
    if (!deleted.ok) {
      return deleted
    }
    return verifyRecordSet(client, change.id, zone, target, [])
  }

  async function verifyRecordSet(
    client: HostingerClient,
    changeId: string,
    zone: string,
    target: DnsRecord,
    expected: DnsRecord[],
  ): Promise<Result> {
    const { attempts, intervalMs } = policy.verify
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const sets = await client.getZone(zone)
      if (!sets.ok) {
        return sets
      }
      const current = recordSetAt(zone, sets.data, target.name, target.type)
      if (!current.hasDisabled && sameRecordSet(current.records, expected)) {
        return succeed()
      }
      if (attempt < attempts) {
        await options.sleep(intervalMs)
      }
    }
    return fail(HOSTINGER_ERROR_MESSAGES.notVerified(changeId, attempts))
  }

  async function confirmPropagation(
    zone: string,
    record: DnsRecord,
    context: ProviderContext,
  ): Promise<Result> {
    const report = await checkPropagation(
      { lookup: options.lookup, sleep: options.sleep, policy },
      zone,
      record,
    )
    if (!report.ok) {
      return report
    }
    const fqdn = toFqdn(zone, record.name)
    const { authoritative, publicResolvers } = report.data
    context.output?.info(
      DNS_PROPAGATION_COPY.authoritative(
        record.type,
        fqdn,
        authoritative.map((answer) => answer.resolver),
      ),
    )
    const pending = publicResolvers.filter((answer) => !answer.matches)
    if (pending.length === 0) {
      context.output?.info(
        DNS_PROPAGATION_COPY.publicPropagated(
          record.type,
          fqdn,
          publicResolvers.map((answer) => answer.resolver),
        ),
      )
    }
    for (const answer of pending) {
      context.output?.warn(
        DNS_PROPAGATION_COPY.publicPending(record.type, fqdn, describeAnswer(answer)),
      )
    }
    return succeed()
  }

  return { id: "dns", plan, apply }
}
