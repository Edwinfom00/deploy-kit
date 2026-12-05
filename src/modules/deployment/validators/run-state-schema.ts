import { z } from "zod"
import { changeSchema } from "@/modules/providers"
import { RUN_STATE_VERSION, RUN_STATUSES, STEP_STATUSES } from "@/modules/deployment/constants"

export const stepStateSchema = z.strictObject({
  status: z.enum(STEP_STATUSES),
  finishedAt: z.iso.datetime().optional(),
  error: z.string().optional(),
})

export const runStateSchema = z.strictObject({
  version: z.literal(RUN_STATE_VERSION),
  runId: z.string().min(1),
  environment: z.string().min(1),
  fingerprint: z.string().min(1),
  status: z.enum(RUN_STATUSES),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  changes: z.array(changeSchema),
  steps: z.record(z.string(), stepStateSchema),
})
