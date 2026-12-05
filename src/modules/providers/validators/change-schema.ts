import { z } from "zod"
import {
  CHANGE_ACTIONS,
  CHANGE_STAGES,
  DNS_RECORD_TYPES,
  PROVIDER_IDS,
} from "@/modules/providers/constants"

export const changeSchema = z.strictObject({
  id: z.string().min(1),
  provider: z.enum(PROVIDER_IDS),
  action: z.enum(CHANGE_ACTIONS),
  resource: z.string().min(1),
  summary: z.string().min(1),
  destructive: z.boolean(),
  stage: z.enum(CHANGE_STAGES).optional(),
  payload: z.record(z.string(), z.json()),
})

export const dnsRecordSchema = z.strictObject({
  type: z.enum(DNS_RECORD_TYPES),
  name: z.string().min(1),
  value: z.string().min(1),
  ttl: z.number().int().positive(),
})
