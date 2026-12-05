import type { Command } from "commander"
import type { CliContext } from "@/lib/cli-context"
import { reportFailure } from "@/lib/report"
import type { ProviderSet } from "@/modules/providers"
import { PLAN_COPY } from "@/modules/deployment/constants"
import {
  ENVIRONMENT_OPTION,
  toDeploymentRequest,
} from "@/modules/deployment/commands/deployment-request"
import { runPreparedDeployment } from "@/modules/deployment/commands/run-prepared-deployment"
import { formatPlan } from "@/modules/deployment/server/format-plan"
import { prepareDeployment } from "@/modules/deployment/server/prepare-deployment"

type DeployOptions = {
  dryRun: boolean
  approveDestructive: boolean
}

export function registerDeployCommand(
  program: Command,
  context: CliContext,
  createProviders: () => ProviderSet,
): void {
  program
    .command("deploy")
    .description("Plan and apply changes, resuming an interrupted run of the same plan")
    .option(...ENVIRONMENT_OPTION)
    .option("--dry-run", "plan only, apply nothing", false)
    .option("--approve-destructive", "approve DNS updates and deletions without a prompt", false)
    .action(async (options: DeployOptions, command: Command) => {
      const providers = createProviders()
      const prepared = await prepareDeployment(toDeploymentRequest(context, command), providers)
      if (!prepared.ok) {
        reportFailure(context, prepared)
        return
      }
      formatPlan(prepared.data.plan).forEach((line) => context.output.info(line))
      if (options.dryRun) {
        context.output.info(PLAN_COPY.dryRun)
        return
      }
      await runPreparedDeployment(context, prepared.data, providers, options.approveDestructive)
    })
}
