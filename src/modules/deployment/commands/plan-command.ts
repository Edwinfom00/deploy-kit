import type { Command } from "commander"
import type { CliContext } from "@/lib/cli-context"
import { reportFailure } from "@/lib/report"
import type { ProviderSet } from "@/modules/providers"
import { PLAN_COPY } from "@/modules/deployment/constants"
import {
  ENVIRONMENT_OPTION,
  toDeploymentRequest,
} from "@/modules/deployment/commands/deployment-request"
import { formatPlan } from "@/modules/deployment/server/format-plan"
import { prepareDeployment } from "@/modules/deployment/server/prepare-deployment"

export function registerPlanCommand(
  program: Command,
  context: CliContext,
  createProviders: () => ProviderSet,
): void {
  program
    .command("plan")
    .description("Show the changes a deployment would make, without applying them")
    .option(...ENVIRONMENT_OPTION)
    .action(async (_options: unknown, command: Command) => {
      const prepared = await prepareDeployment(
        toDeploymentRequest(context, command),
        createProviders(),
      )
      if (!prepared.ok) {
        reportFailure(context, prepared)
        return
      }
      formatPlan(prepared.data.plan).forEach((line) => context.output.info(line))
      context.output.info(PLAN_COPY.dryRun)
    })
}
