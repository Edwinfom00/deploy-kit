import { isIP } from "node:net"
import type {
  DnsRecord,
  DnsRecordType,
  HostingerRecordSet,
  HostingerZoneUpdate,
} from "@/modules/providers/@types"
import { DNS_APEX_NAME, DNS_RECORD_TYPES } from "@/modules/providers/constants"
import {
  HOSTINGER_ALIAS_TYPE,
  HOSTINGER_DELEGATION_TYPE,
  HOSTINGER_ERROR_MESSAGES,
} from "@/modules/providers/constants/hostinger"
import { toFqdn } from "@/modules/providers/server/dns-diff"

const HOSTNAME_VALUE_TYPES = new Set(["CNAME", HOSTINGER_ALIAS_TYPE, HOSTINGER_DELEGATION_TYPE])
const TRAILING_DOT = /\.$/

type NormalizedRecordSet = HostingerRecordSet & { name: string; type: string }

export type RecordSetState = {
  records: DnsRecord[]
  hasDisabled: boolean
}

export function isManagedRecordType(type: string): type is DnsRecordType {
  return DNS_RECORD_TYPES.some((managed) => managed === type)
}

export function normalizeRecordName(zone: string, name: string): string {
  const lowered = name.trim().toLowerCase().replace(TRAILING_DOT, "")
  if (lowered === "" || lowered === DNS_APEX_NAME || lowered === zone) {
    return DNS_APEX_NAME
  }
  return lowered.endsWith(`.${zone}`) ? lowered.slice(0, -(zone.length + 1)) : lowered
}

export function normalizeRecordValue(type: string, value: string): string {
  const trimmed = value.trim()
  if (HOSTNAME_VALUE_TYPES.has(type)) {
    return trimmed.toLowerCase().replace(TRAILING_DOT, "")
  }
  if (type === "AAAA" && isIP(trimmed) === 6) {
    return new URL(`http://[${trimmed}]`).hostname.slice(1, -1)
  }
  return trimmed
}

export function normalizeRecord(record: DnsRecord): DnsRecord {
  return { ...record, value: normalizeRecordValue(record.type, record.value) }
}

function normalizeRecordSets(zone: string, sets: HostingerRecordSet[]): NormalizedRecordSet[] {
  return sets.map((set) => ({
    ...set,
    name: normalizeRecordName(zone, set.name),
    type: set.type.trim().toUpperCase(),
  }))
}

function isDisabled(record: HostingerRecordSet["records"][number]): boolean {
  return record.is_disabled === true
}

function enabledRecords(set: NormalizedRecordSet): DnsRecord[] {
  const { type } = set
  if (!isManagedRecordType(type)) {
    return []
  }
  return set.records
    .filter((record) => !isDisabled(record))
    .map((record) => ({
      type,
      name: set.name,
      value: normalizeRecordValue(type, record.content),
      ttl: set.ttl,
    }))
}

export function toDnsRecords(zone: string, sets: HostingerRecordSet[]): DnsRecord[] {
  return normalizeRecordSets(zone, sets).flatMap(enabledRecords)
}

export function recordSetAt(
  zone: string,
  sets: HostingerRecordSet[],
  name: string,
  type: DnsRecordType,
): RecordSetState {
  const matching = normalizeRecordSets(zone, sets).filter(
    (set) => set.name === name && set.type === type,
  )
  return {
    records: matching.flatMap(enabledRecords),
    hasDisabled: matching.some((set) => set.records.some(isDisabled)),
  }
}

export function findZoneConflicts(
  zone: string,
  desired: DnsRecord[],
  sets: HostingerRecordSet[],
): string[] {
  const normalized = normalizeRecordSets(zone, sets)
  return desired.flatMap((record) => {
    const fqdn = toFqdn(zone, record.name)
    const atName = normalized.filter((set) => set.name === record.name)
    const disabled = atName
      .filter((set) => isRelatedType(set.type, record.type) && set.records.some(isDisabled))
      .map((set) => HOSTINGER_ERROR_MESSAGES.disabledRecord(set.type, fqdn))
    const blocking = atName
      .filter((set) => !isManagedRecordType(set.type) && blocksDesiredRecord(set.type, record.type))
      .map((set) => HOSTINGER_ERROR_MESSAGES.cannotCoexist(set.type, fqdn, record.type))
    const delegations = normalized
      .filter((set) => isDelegationAbove(set, record.name))
      .map((set) => HOSTINGER_ERROR_MESSAGES.delegated(fqdn, toFqdn(zone, set.name)))
    return [...disabled, ...blocking, ...delegations]
  })
}

function isRelatedType(existingType: string, desiredType: DnsRecordType): boolean {
  return existingType === desiredType || existingType === "CNAME" || desiredType === "CNAME"
}

function blocksDesiredRecord(existingType: string, desiredType: DnsRecordType): boolean {
  if (existingType === HOSTINGER_DELEGATION_TYPE) {
    return false
  }
  if (desiredType === "CNAME") {
    return true
  }
  return existingType === HOSTINGER_ALIAS_TYPE && desiredType !== "TXT"
}

function isDelegationAbove(set: NormalizedRecordSet, name: string): boolean {
  return (
    set.type === HOSTINGER_DELEGATION_TYPE &&
    set.name !== DNS_APEX_NAME &&
    (name === set.name || name.endsWith(`.${set.name}`))
  )
}

export function sameRecordSet(left: DnsRecord[], right: DnsRecord[]): boolean {
  const keys = (records: DnsRecord[]) =>
    [...new Set(records.map(recordKey))].sort((first, second) => first.localeCompare(second))
  const [leftKeys, rightKeys] = [keys(left), keys(right)]
  return (
    leftKeys.length === rightKeys.length && leftKeys.every((key, index) => key === rightKeys[index])
  )
}

function recordKey(record: DnsRecord): string {
  const { type, name, value, ttl } = normalizeRecord(record)
  return [type, name, value, ttl].join(" ")
}

export function toZoneUpdate(record: DnsRecord, overwrite: boolean): HostingerZoneUpdate {
  return {
    overwrite,
    zone: [
      {
        name: record.name,
        type: record.type,
        ttl: record.ttl,
        records: [{ content: toHostingerContent(record) }],
      },
    ],
  }
}

function toHostingerContent(record: DnsRecord): string {
  return record.type === "CNAME" ? `${record.value}.` : record.value
}
