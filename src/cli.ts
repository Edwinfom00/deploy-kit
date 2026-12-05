import type { CliContext } from "@/lib/cli-context"
import { createConsoleOutput } from "@/lib/output"
import { confirmInTerminal, readSecretFromTerminal } from "@/lib/terminal"
import { createProviders } from "@/modules/providers"
import { createProgram } from "@/program"

const context: CliContext = {
  output: createConsoleOutput(),
  cwd: process.cwd(),
  env: process.env,
  isInteractive: Boolean(process.stdin.isTTY && process.stderr.isTTY),
  confirm: confirmInTerminal,
  readSecret: readSecretFromTerminal,
  setExitCode: (code) => {
    process.exitCode = code
  },
}

await createProgram(context, createProviders).parseAsync(process.argv)
