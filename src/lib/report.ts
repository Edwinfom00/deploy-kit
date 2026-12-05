import type { CliContext } from "@/lib/cli-context"
import { EXIT_CODES, type ExitCode } from "@/lib/exit-codes"
import type { Failure } from "@/lib/result"

export function reportFailure(
  context: CliContext,
  failure: Failure,
  exitCode: ExitCode = EXIT_CODES.failure,
): void {
  context.output.error(failure.message)
  for (const [field, messages] of Object.entries(failure.fieldErrors ?? {})) {
    for (const message of messages ?? []) {
      context.output.error(`  ${field}: ${message}`)
    }
  }
  context.setExitCode(exitCode)
}
