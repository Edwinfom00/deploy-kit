import type { Command } from "commander"
import type { CliContext } from "@/lib/cli-context"
import { reportFailure } from "@/lib/report"
import { STATUS_COPY } from "@/modules/deployment/constants"
import {
  ENVIRONMENT_OPTION,
  toDeploymentRequest,
} from "@/modules/deployment/commands/deployment-request"
import { loadRunState } from "@/modules/deployment/server/prepare-deployment"

export function registerStatusCommand(program: Command, context: CliContext): void {
  program
    .command("status")
    .description("Show the recorded state of the last deployment run")
    .option(...ENVIRONMENT_OPTION)
    .action(async (_options: unknown, command: Command) => {
      const loaded = await loadRunState(toDeploymentRequest(context, command))
      if (!loaded.ok) {
        reportFailure(context, loaded)
        return
      }
      const { environment, state } = loaded.data
      if (state === undefined) {
        context.output.info(STATUS_COPY.none(environment))
        return
      }
      context.output.info(STATUS_COPY.summary(state.runId, state.status, state.updatedAt))
      for (const change of state.changes) {
        const step = state.steps[change.id]
        context.output.info(STATUS_COPY.step(step?.status ?? "pending", change.id, step?.error))
      }
    })
}
