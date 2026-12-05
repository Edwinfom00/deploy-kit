import type { z } from "zod"
import type { Result } from "@/lib/result"
import type { Change } from "@/modules/providers"
import type {
  runStateSchema,
  stepStateSchema,
} from "@/modules/deployment/validators/run-state-schema"

export type RunState = z.infer<typeof runStateSchema>

export type StepState = z.infer<typeof stepStateSchema>

export type Plan = {
  environment: string
  fingerprint: string
  changes: Change[]
}

export type ApprovalGate = (destructiveChanges: Change[]) => Promise<boolean>

export type RunStore = {
  pathFor(environment: string): string
  load(environment: string): Promise<Result<RunState | undefined>>
  save(state: RunState): Promise<Result>
}

export type ExecutionReport =
  | { outcome: "approval-declined"; destructive: Change[] }
  | { outcome: "up-to-date"; state: RunState }
  | { outcome: "applied"; state: RunState; applied: string[]; skipped: string[] }
