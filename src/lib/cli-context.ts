import type { Output } from "@/lib/output"

export type CliContext = {
  output: Output
  cwd: string
  env: NodeJS.ProcessEnv
  isInteractive: boolean
  confirm(question: string): Promise<boolean>
  readSecret(question: string): Promise<string>
  setExitCode(code: number): void
}
