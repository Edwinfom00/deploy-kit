import { z } from "zod"
import { DNS_RECORD_TYPES } from "@/modules/providers/constants"

export const hostingerRecordSetSchema = z.object({
  name: z.string().min(1),
  type: z.string().min(1),
  ttl: z.number().int().nonnegative(),
  records: z.array(
    z.object({
      content: z.string(),
      is_disabled: z.boolean().nullish(),
    }),
  ),
})

export const hostingerZoneSchema = z.array(hostingerRecordSetSchema)

export const hostingerErrorSchema = z.object({
  message: z.string().optional(),
  errors: z.record(z.string(), z.array(z.string())).optional().catch(undefined),
  correlation_id: z.string().optional(),
})

export const hostingerZoneUpdateSchema = z.strictObject({
  overwrite: z.boolean(),
  zone: z
    .array(
      z.strictObject({
        name: z.string().min(1),
        type: z.enum(DNS_RECORD_TYPES),
        ttl: z.number().int().positive(),
        records: z.array(z.strictObject({ content: z.string().min(1) })).min(1),
      }),
    )
    .min(1),
})
