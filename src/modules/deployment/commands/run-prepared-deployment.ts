import type { CliContext } from "@/lib/cli-context"
import { EXIT_CODES } from "@/lib/exit-codes"
import { reportFailure } from "@/lib/report"
import { fail } from "@/lib/result"
import type { ProviderSet } from "@/modules/providers"
import { DEPLOY_COPY, DEPLOYMENT_ERROR_MESSAGES } from "@/modules/deployment/constants"
import { createApprovalGate } from "@/modules/deployment/server/approval-gate"
import { executePlan } from "@/modules/deployment/server/executor"
import type { PreparedDeployment } from "@/modules/deployment/server/prepare-deployment"

export async function runPreparedDeployment(
  context: CliContext,
  prepared: PreparedDeployment,
  providers: ProviderSet,
  approveDestructive: boolean,
): Promise<void> {
  const executed = await executePlan({
    ...prepared,
    providers,
    approve: createApprovalGate({
      preApproved: approveDestructive,
      isInteractive: context.isInteractive,
      confirm: context.confirm,
    }),
    onStep: ({ changeId, status }) =>
      context.output.info(
        status === "applied" ? DEPLOY_COPY.applied(changeId) : DEPLOY_COPY.skipped(changeId),
      ),
  })
  if (!executed.ok) {
    reportFailure(context, executed)
    return
  }
  const report = executed.data
  switch (report.outcome) {
    case "approval-declined":
      reportFailure(
        context,
        fail(DEPLOYMENT_ERROR_MESSAGES.approvalDeclined(report.destructive.length)),
        EXIT_CODES.approvalRequired,
      )
      return
    case "up-to-date":
      context.output.info(DEPLOY_COPY.upToDate)
      return
    case "applied":
      context.output.info(DEPLOY_COPY.completed(report.state.runId, report.applied.length))
  }
}
