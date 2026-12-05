import { errorMessage, fail, succeed, type Result } from "@/lib/result"
import type {
  DnsLookup,
  DnsRecord,
  HostingerDnsPolicy,
  PropagationReport,
  ResolverAnswer,
  Sleep,
} from "@/modules/providers/@types"
import {
  DNS_PROPAGATION_COPY,
  HOSTINGER_ERROR_MESSAGES,
  PUBLIC_DNS_RESOLVERS,
} from "@/modules/providers/constants/hostinger"
import { toFqdn } from "@/modules/providers/server/dns-diff"
import { normalizeRecordValue } from "@/modules/providers/server/hostinger-zone"

export type PropagationOptions = {
  lookup: DnsLookup
  sleep: Sleep
  policy: HostingerDnsPolicy
}

type ResolverTarget = { name: string; servers: readonly string[] }

type PollSchedule = { attempts: number; intervalMs: number }

export async function checkPropagation(
  options: PropagationOptions,
  zone: string,
  record: DnsRecord,
): Promise<Result<PropagationReport>> {
  const nameservers = await findAuthoritativeServers(options.lookup, zone)
  if (!nameservers.ok) {
    return nameservers
  }
  const fqdn = toFqdn(zone, record.name)
  const authoritative = await pollUntilServed(
    options,
    nameservers.data,
    fqdn,
    record,
    options.policy.authoritative,
  )
  if (!authoritative.every((answer) => answer.matches)) {
    return fail(
      HOSTINGER_ERROR_MESSAGES.notAuthoritative(
        record.type,
        fqdn,
        authoritative.map(describeAnswer).join("; "),
      ),
    )
  }
  const publicResolvers = await pollUntilServed(
    options,
    PUBLIC_DNS_RESOLVERS,
    fqdn,
    record,
    options.policy.publicResolvers,
  )
  return succeed({ authoritative, publicResolvers })
}

export function describeAnswer(answer: ResolverAnswer): string {
  return DNS_PROPAGATION_COPY.answer(answer.resolver, answer.values, answer.error)
}

async function findAuthoritativeServers(
  lookup: DnsLookup,
  zone: string,
): Promise<Result<ResolverTarget[]>> {
  try {
    const hosts = await lookup.query(zone, "NS")
    const targets = await Promise.all(
      hosts.map(async (host) => ({ name: host, servers: await lookup.query(host, "A") })),
    )
    const reachable = targets.filter((target) => target.servers.length > 0)
    return reachable.length > 0
      ? succeed(reachable)
      : fail(HOSTINGER_ERROR_MESSAGES.noNameservers(zone))
  } catch (error) {
    return fail(HOSTINGER_ERROR_MESSAGES.lookupFailed(zone, errorMessage(error)))
  }
}

async function pollUntilServed(
  options: PropagationOptions,
  targets: readonly ResolverTarget[],
  fqdn: string,
  record: DnsRecord,
  schedule: PollSchedule,
): Promise<ResolverAnswer[]> {
  let answers = await queryAll(options.lookup, targets, fqdn, record)
  for (let attempt = 1; attempt < schedule.attempts; attempt += 1) {
    if (answers.every((answer) => answer.matches)) {
      return answers
    }
    await options.sleep(schedule.intervalMs)
    answers = await queryAll(options.lookup, targets, fqdn, record)
  }
  return answers
}

function queryAll(
  lookup: DnsLookup,
  targets: readonly ResolverTarget[],
  fqdn: string,
  record: DnsRecord,
): Promise<ResolverAnswer[]> {
  return Promise.all(
    targets.map(async (target): Promise<ResolverAnswer> => {
      try {
        const values = [
          ...new Set(
            (await lookup.query(fqdn, record.type, target.servers)).map((value) =>
              normalizeRecordValue(record.type, value),
            ),
          ),
        ]
        const matches = values.length === 1 && values[0] === record.value
        return { resolver: target.name, values, matches }
      } catch (error) {
        return { resolver: target.name, values: [], matches: false, error: errorMessage(error) }
      }
    }),
  )
}
