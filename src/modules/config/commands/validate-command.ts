import type { Command } from "commander"
import type { CliContext } from "@/lib/cli-context"
import { EXIT_CODES } from "@/lib/exit-codes"
import { reportFailure } from "@/lib/report"
import { VALIDATE_COPY } from "@/modules/config/constants"
import { loadConfig } from "@/modules/config/server/load-config"

export function registerValidateCommand(program: Command, context: CliContext): void {
  program
    .command("validate")
    .description("Validate the configuration file without contacting any provider")
    .action(async (_options: unknown, command: Command) => {
      const { config } = command.optsWithGlobals<{ config: string }>()
      const loaded = await loadConfig(context.cwd, config)
      if (!loaded.ok) {
        reportFailure(context, loaded, EXIT_CODES.invalidInput)
        return
      }
      context.output.info(
        VALIDATE_COPY.valid(loaded.data.path, Object.keys(loaded.data.config.environments)),
      )
    })
}
