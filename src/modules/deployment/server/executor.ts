import { randomUUID } from "node:crypto"
import { errorMessage, fail, succeed, type Result } from "@/lib/result"
import type { Change, ProviderContext, ProviderSet } from "@/modules/providers"
import type {
  ApprovalGate,
  ExecutionReport,
  Plan,
  RunState,
  RunStore,
} from "@/modules/deployment/@types"
import { DEPLOYMENT_ERROR_MESSAGES, RUN_STATE_VERSION } from "@/modules/deployment/constants"

export type ExecutePlanOptions = {
  plan: Plan
  providers: ProviderSet
  context: ProviderContext
  store: RunStore
  approve: ApprovalGate
  previous?: RunState
  onStep?: (event: { changeId: string; status: "applied" | "skipped" }) => void
  now?: () => Date
}

export async function executePlan(options: ExecutePlanOptions): Promise<Result<ExecutionReport>> {
  const { plan, providers, context, store, approve, onStep } = options
  const now = options.now ?? (() => new Date())
  const state = isResumable(options.previous, plan)
    ? structuredClone(options.previous)
    : createRunState(plan, now())

  const skipped = plan.changes
    .filter((change) => state.steps[change.id]?.status === "completed")
    .map((change) => change.id)
  const pending = plan.changes.filter((change) => state.steps[change.id]?.status !== "completed")

  const destructive = pending.filter((change) => change.destructive)
  if (destructive.length > 0 && !(await approve(destructive))) {
    return succeed({ outcome: "approval-declined", destructive })
  }

  if (pending.length === 0) {
    state.status = "completed"
    state.updatedAt = now().toISOString()
    const saved = await store.save(state)
    return saved.ok ? succeed({ outcome: "up-to-date", state }) : saved
  }

  for (const changeId of skipped) {
    onStep?.({ changeId, status: "skipped" })
  }

  state.status = "running"
  state.updatedAt = now().toISOString()
  const started = await store.save(state)
  if (!started.ok) {
    return started
  }

  const applied: string[] = []
  for (const change of pending) {
    const result = await applyChange(providers, change, context)
    state.updatedAt = now().toISOString()
    if (!result.ok) {
      state.status = "failed"
      state.steps[change.id] = {
        status: "failed",
        finishedAt: state.updatedAt,
        error: result.message,
      }
      const saved = await store.save(state)
      return saved.ok
        ? fail(DEPLOYMENT_ERROR_MESSAGES.stepFailed(change.id, result.message))
        : saved
    }
    state.steps[change.id] = { status: "completed", finishedAt: state.updatedAt }
    const saved = await store.save(state)
    if (!saved.ok) {
      return saved
    }
    applied.push(change.id)
    onStep?.({ changeId: change.id, status: "applied" })
  }

  state.status = "completed"
  const finished = await store.save(state)
  return finished.ok ? succeed({ outcome: "applied", state, applied, skipped }) : finished
}

function isResumable(previous: RunState | undefined, plan: Plan): previous is RunState {
  return (
    previous !== undefined &&
    previous.status !== "completed" &&
    previous.environment === plan.environment &&
    previous.fingerprint === plan.fingerprint
  )
}

function createRunState(plan: Plan, startedAt: Date): RunState {
  const timestamp = startedAt.toISOString()
  return {
    version: RUN_STATE_VERSION,
    runId: randomUUID(),
    environment: plan.environment,
    fingerprint: plan.fingerprint,
    status: "running",
    createdAt: timestamp,
    updatedAt: timestamp,
    changes: plan.changes,
    steps: Object.fromEntries(plan.changes.map((change) => [change.id, { status: "pending" }])),
  }
}

async function applyChange(
  providers: ProviderSet,
  change: Change,
  context: ProviderContext,
): Promise<Result> {
  try {
    return await providers[change.provider].apply(change, context)
  } catch (error) {
    return fail(errorMessage(error))
  }
}
