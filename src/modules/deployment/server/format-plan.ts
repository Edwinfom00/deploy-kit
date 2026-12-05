import type { Plan } from "@/modules/deployment/@types"
import { CHANGE_SYMBOLS, PLAN_COPY } from "@/modules/deployment/constants"

export function formatPlan(plan: Plan): string[] {
  if (plan.changes.length === 0) {
    return [PLAN_COPY.header(plan.environment, plan.fingerprint), PLAN_COPY.empty]
  }
  const destructiveCount = plan.changes.filter((change) => change.destructive).length
  return [
    PLAN_COPY.header(plan.environment, plan.fingerprint),
    ...plan.changes.map((change) =>
      PLAN_COPY.row(
        CHANGE_SYMBOLS[change.action],
        change.provider,
        change.summary,
        change.destructive,
      ),
    ),
    PLAN_COPY.totals(plan.changes.length, destructiveCount),
  ]
}
