import type { Command } from "commander"
import type { CliContext } from "@/lib/cli-context"
import { reportFailure } from "@/lib/report"
import { INIT_COPY } from "@/modules/config/constants"
import { writeConfigTemplate } from "@/modules/config/server/write-config-template"

export function registerInitCommand(program: Command, context: CliContext): void {
  program
    .command("init")
    .description("Create a starter deploy-kit.yaml")
    .option("-f, --force", "overwrite an existing configuration file", false)
    .action(async (options: { force: boolean }, command: Command) => {
      const { config } = command.optsWithGlobals<{ config: string }>()
      const written = await writeConfigTemplate(context.cwd, config, options.force)
      if (!written.ok) {
        reportFailure(context, written)
        return
      }
      context.output.info(INIT_COPY.created(written.data))
      context.output.info(INIT_COPY.nextSteps)
    })
}
