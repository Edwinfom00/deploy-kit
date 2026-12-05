import type { Command } from "commander"
import type { CliContext } from "@/lib/cli-context"
import type { DeploymentRequest } from "@/modules/deployment/server/prepare-deployment"

export const ENVIRONMENT_OPTION = ["-e, --environment <name>", "environment to target"] as const

export function toDeploymentRequest(context: CliContext, command: Command): DeploymentRequest {
  const options = command.optsWithGlobals<{ config: string; environment?: string }>()
  return {
    cwd: context.cwd,
    env: context.env,
    configPath: options.config,
    environment: options.environment,
    output: context.output,
  }
}
