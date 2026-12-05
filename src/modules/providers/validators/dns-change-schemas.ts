import { isIP } from "node:net"
import { z } from "zod"
import type { DnsRecord } from "@/modules/providers/@types"
import {
  DNS_HOSTNAME_PATTERN,
  DNS_RECORD_NAME_PATTERN,
  DNS_TTL_RANGE,
  HOSTINGER_ERROR_MESSAGES,
} from "@/modules/providers/constants/hostinger"
import { dnsRecordSchema } from "@/modules/providers/validators/change-schema"

const IP_VERSIONS: Partial<Record<DnsRecord["type"], number>> = { A: 4, AAAA: 6 }

function isValidRecordValue(record: DnsRecord): boolean {
  const ipVersion = IP_VERSIONS[record.type]
  if (ipVersion !== undefined) {
    return isIP(record.value) === ipVersion
  }
  return record.type === "CNAME" ? DNS_HOSTNAME_PATTERN.test(record.value) : true
}

const zoneSchema = z.string().regex(DNS_HOSTNAME_PATTERN)

export const managedDnsRecordSchema = dnsRecordSchema
  .refine((record) => DNS_RECORD_NAME_PATTERN.test(record.name), {
    message: HOSTINGER_ERROR_MESSAGES.invalidRecordName,
    path: ["name"],
  })
  .refine((record) => record.ttl >= DNS_TTL_RANGE.min && record.ttl <= DNS_TTL_RANGE.max, {
    message: HOSTINGER_ERROR_MESSAGES.invalidTtl,
    path: ["ttl"],
  })
  .superRefine((record, context) => {
    if (!isValidRecordValue(record)) {
      context.addIssue({
        code: "custom",
        message: HOSTINGER_ERROR_MESSAGES.invalidRecordValue(record.type),
        path: ["value"],
      })
    }
  })

const deletedRecordSetSchema = z
  .array(dnsRecordSchema)
  .min(1)
  .refine(
    (records) =>
      records.every(
        (record) => record.name === records[0]?.name && record.type === records[0]?.type,
      ),
    { message: HOSTINGER_ERROR_MESSAGES.mixedRecordSet },
  )

const dnsChangeBase = { id: z.string().min(1), provider: z.literal("dns") }

export const dnsChangeSchema = z.discriminatedUnion("action", [
  z.object({
    ...dnsChangeBase,
    action: z.literal("create"),
    payload: z.strictObject({ zone: zoneSchema, record: managedDnsRecordSchema }),
  }),
  z.object({
    ...dnsChangeBase,
    action: z.literal("update"),
    payload: z.strictObject({
      zone: zoneSchema,
      record: managedDnsRecordSchema,
      previous: z.array(dnsRecordSchema).min(1),
    }),
  }),
  z.object({
    ...dnsChangeBase,
    action: z.literal("delete"),
    payload: z.strictObject({ zone: zoneSchema, records: deletedRecordSetSchema }),
  }),
])
