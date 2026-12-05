import { CREDENTIAL_ENV_VARS } from "@/modules/credentials"

export const STATE_DIRECTORY = ".deploy-kit"
export const RUNS_DIRECTORY = "runs"
export const RUN_STATE_VERSION = 1
export const RUN_STATUSES = ["running", "failed", "completed"] as const
export const STEP_STATUSES = ["pending", "completed", "failed"] as const
export const DEPLOY_WORKFLOW_SECRETS = [CREDENTIAL_ENV_VARS.dokploy]
export const SHORT_FINGERPRINT_LENGTH = 12
export const IMAGE_PATH_SEPARATOR = "/"

export const CHANGE_SYMBOLS = {
  create: "+",
  update: "~",
  delete: "-",
} as const

export const DEPLOYMENT_ERROR_MESSAGES = {
  planFailed: (provider: string, reason: string) => `Planning failed for ${provider}: ${reason}`,
  stepFailed: (changeId: string, reason: string) =>
    `Step ${changeId} failed: ${reason}. Fix the cause, then run "deploy-kit resume".`,
  stateUnreadable: (path: string, reason: string) => `Could not read run state ${path}: ${reason}`,
  stateCorrupt: (path: string) => `Run state ${path} is corrupt. Delete it to start a fresh run.`,
  stateWriteFailed: (path: string, reason: string) =>
    `Could not write run state ${path}: ${reason}`,
  nothingToResume: (environment: string) =>
    `There is no interrupted deployment to resume for "${environment}".`,
  approvalDeclined: (count: number) =>
    `${count} destructive change(s) were not approved. Nothing was applied. Re-run with --approve-destructive or confirm interactively.`,
} as const

export const PLAN_COPY = {
  header: (environment: string, fingerprint: string) =>
    `Plan for ${environment} (${fingerprint.slice(0, SHORT_FINGERPRINT_LENGTH)})`,
  row: (symbol: string, provider: string, summary: string, destructive: boolean) =>
    `  ${symbol} ${provider.padEnd(8)} ${summary}${destructive ? "  [destructive]" : ""}`,
  totals: (count: number, destructive: number) => `${count} change(s), ${destructive} destructive`,
  empty: "No changes. The infrastructure already matches the configuration.",
  dryRun: "Dry run: nothing was applied.",
} as const

export const DEPLOY_COPY = {
  confirmDestructive: (count: number) =>
    `Apply ${count} destructive change(s) listed above? Type "yes" to continue:`,
  resuming: (runId: string, completed: number) =>
    `Resuming run ${runId}, ${completed} step(s) already completed.`,
  applied: (changeId: string) => `  done ${changeId}`,
  skipped: (changeId: string) => `  skip ${changeId} (already completed)`,
  upToDate: "Nothing to apply.",
  completed: (runId: string, count: number) => `Run ${runId} completed, ${count} step(s) applied.`,
} as const

export const STATUS_COPY = {
  none: (environment: string) => `No deployment recorded for "${environment}".`,
  summary: (runId: string, status: string, updatedAt: string) =>
    `Run ${runId}: ${status} (updated ${updatedAt})`,
  step: (status: string, changeId: string, error: string | undefined) =>
    `  ${status.padEnd(9)} ${changeId}${error ? `  ${error}` : ""}`,
} as const
