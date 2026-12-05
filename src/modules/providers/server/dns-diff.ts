import type { Change, DnsRecord, DnsRecordType } from "@/modules/providers/@types"
import { CHANGE_COPY, DNS_APEX_NAME } from "@/modules/providers/constants"
import { createChange } from "@/modules/providers/server/create-change"

const EXCLUSIVE_RECORD_TYPE: DnsRecordType = "CNAME"

export function diffDnsZone(zone: string, desired: DnsRecord[], actual: DnsRecord[]): Change[] {
  return desired.flatMap((record) => diffDnsRecord(zone, record, actual))
}

function diffDnsRecord(zone: string, record: DnsRecord, actual: DnsRecord[]): Change[] {
  const atName = actual.filter((existing) => existing.name === record.name)
  const sameType = atName.filter((existing) => existing.type === record.type)
  const conflicting = atName.filter(
    (existing) => existing.type !== record.type && conflicts(existing.type, record.type),
  )
  const fqdn = toFqdn(zone, record.name)

  const conflictingTypes = [...new Set(conflicting.map((existing) => existing.type))]
  const deletions = conflictingTypes.map((type) => {
    const records = conflicting.filter((existing) => existing.type === type)
    return createChange({
      provider: "dns",
      action: "delete",
      resource: `${zone}/${type}/${record.name}`,
      summary: CHANGE_COPY.deleteRecord(
        type,
        fqdn,
        records.map((existing) => existing.value).join(", "),
      ),
      destructive: true,
      payload: { zone, records },
    })
  })

  if (sameType.length === 0) {
    return [
      ...deletions,
      createChange({
        provider: "dns",
        action: "create",
        resource: `${zone}/${record.type}/${record.name}`,
        summary: CHANGE_COPY.createRecord(record.type, fqdn, record.value),
        destructive: false,
        payload: { zone, record },
      }),
    ]
  }

  if (sameType.length === 1 && isSameRecord(sameType[0], record)) {
    return deletions
  }

  return [
    ...deletions,
    createChange({
      provider: "dns",
      action: "update",
      resource: `${zone}/${record.type}/${record.name}`,
      summary: CHANGE_COPY.updateRecord(
        record.type,
        fqdn,
        sameType.map((existing) => existing.value).join(", "),
        record.value,
      ),
      destructive: true,
      payload: { zone, record, previous: sameType },
    }),
  ]
}

function conflicts(left: DnsRecordType, right: DnsRecordType): boolean {
  return left === EXCLUSIVE_RECORD_TYPE || right === EXCLUSIVE_RECORD_TYPE
}

function isSameRecord(existing: DnsRecord | undefined, record: DnsRecord): boolean {
  return existing !== undefined && existing.value === record.value && existing.ttl === record.ttl
}

export function toFqdn(zone: string, name: string): string {
  return name === DNS_APEX_NAME ? zone : `${name}.${zone}`
}

export function toRecordName(zone: string, host: string): string {
  return host === zone ? DNS_APEX_NAME : host.slice(0, -(zone.length + 1))
}
