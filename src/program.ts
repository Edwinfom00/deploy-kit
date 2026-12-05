import { Command } from "commander"
import type { CliContext } from "@/lib/cli-context"
import { CONFIG_FILE_NAME, registerInitCommand, registerValidateCommand } from "@/modules/config"
import { registerCredentialsCommand } from "@/modules/credentials"
import {
  registerDeployCommand,
  registerPlanCommand,
  registerResumeCommand,
  registerStatusCommand,
} from "@/modules/deployment"
import type { ProviderSet } from "@/modules/providers"

export const CLI_NAME = "deploy-kit"
export const CLI_VERSION = "0.1.0"
export const CLI_DESCRIPTION =
  "Provision and deploy applications through Dokploy, GitHub Actions, GHCR and Hostinger DNS"

export function createProgram(context: CliContext, createProviders: () => ProviderSet): Command {
  const program = new Command()
    .name(CLI_NAME)
    .description(CLI_DESCRIPTION)
    .version(CLI_VERSION)
    .option("-c, --config <path>", "path to the configuration file", CONFIG_FILE_NAME)
    .showHelpAfterError()

  registerInitCommand(program, context)
  registerValidateCommand(program, context)
  registerPlanCommand(program, context, createProviders)
  registerDeployCommand(program, context, createProviders)
  registerResumeCommand(program, context, createProviders)
  registerStatusCommand(program, context)
  registerCredentialsCommand(program, context)

  return program
}
