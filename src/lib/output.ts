export type Output = {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
}

export function createConsoleOutput(): Output {
  return {
    info: (message) => process.stdout.write(`${message}\n`),
    warn: (message) => process.stderr.write(`${message}\n`),
    error: (message) => process.stderr.write(`${message}\n`),
  }
}
