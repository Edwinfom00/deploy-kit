import type { Command } from "commander"
import type { CliContext } from "@/lib/cli-context"
import { reportFailure } from "@/lib/report"
import type { ProviderSet } from "@/modules/providers"
import { DEPLOY_COPY, PLAN_COPY } from "@/modules/deployment/constants"
import {
  ENVIRONMENT_OPTION,
  toDeploymentRequest,
} from "@/modules/deployment/commands/deployment-request"
import { runPreparedDeployment } from "@/modules/deployment/commands/run-prepared-deployment"
import { formatPlan } from "@/modules/deployment/server/format-plan"
import { prepareResume } from "@/modules/deployment/server/prepare-deployment"

type ResumeOptions = {
  dryRun: boolean
  approveDestructive: boolean
}

export function registerResumeCommand(
  program: Command,
  context: CliContext,
  createProviders: () => ProviderSet,
): void {
  program
    .command("resume")
    .description("Continue the last interrupted deployment from its recorded plan")
    .option(...ENVIRONMENT_OPTION)
    .option("--dry-run", "show the remaining steps, apply nothing", false)
    .option("--approve-destructive", "approve DNS updates and deletions without a prompt", false)
    .action(async (options: ResumeOptions, command: Command) => {
      const prepared = await prepareResume(toDeploymentRequest(context, command))
      if (!prepared.ok) {
        reportFailure(context, prepared)
        return
      }
      const { plan, previous } = prepared.data
      const completed = Object.values(previous?.steps ?? {}).filter(
        (step) => step.status === "completed",
      ).length
      context.output.info(DEPLOY_COPY.resuming(previous?.runId ?? "", completed))
      formatPlan(plan).forEach((line) => context.output.info(line))
      if (options.dryRun) {
        context.output.info(PLAN_COPY.dryRun)
        return
      }
      await runPreparedDeployment(
        context,
        prepared.data,
        createProviders(),
        options.approveDestructive,
      )
    })
}
