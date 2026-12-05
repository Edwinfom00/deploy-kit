import type { CliContext } from "@/lib/cli-context"
import type { ProviderSet } from "@/modules/providers"
import { createProviders } from "@/modules/providers"
import { createProgram } from "@/program"

export type CliRun = {
  stdout: string[]
  stderr: string[]
  exitCode: number
}

export async function runCli(
  args: string[],
  options: {
    cwd: string
    env?: NodeJS.ProcessEnv
    providers?: ProviderSet
    isInteractive?: boolean
    confirmAnswer?: boolean
    secret?: string
  },
): Promise<CliRun> {
  const run: CliRun = { stdout: [], stderr: [], exitCode: 0 }
  const context: CliContext = {
    output: {
      info: (message) => run.stdout.push(message),
      warn: (message) => run.stderr.push(message),
      error: (message) => run.stderr.push(message),
    },
    cwd: options.cwd,
    env: options.env ?? {},
    isInteractive: options.isInteractive ?? false,
    confirm: async () => options.confirmAnswer ?? false,
    readSecret: async () => options.secret ?? "",
    setExitCode: (code) => {
      run.exitCode = code
    },
  }
  const providers = options.providers
  const program = createProgram(context, providers ? () => providers : createProviders)
  program.exitOverride()
  program.configureOutput({
    writeOut: (text) => run.stdout.push(text.trimEnd()),
    writeErr: (text) => run.stderr.push(text.trimEnd()),
  })
  await program.parseAsync(["node", "deploy-kit", ...args])
  return run
}
