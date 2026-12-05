import { createInterface } from "node:readline/promises"

const AFFIRMATIVE_ANSWER = "yes"
const CTRL_C = "\u0003"
const BACKSPACE_CODES = new Set(["\u0008", "\u007f"])
const LINE_ENDINGS = new Set(["\r", "\n", "\u0004"])

export async function confirmInTerminal(question: string): Promise<boolean> {
  const readline = createInterface({ input: process.stdin, output: process.stderr })
  try {
    const answer = await readline.question(`${question} `)
    return answer.trim().toLowerCase() === AFFIRMATIVE_ANSWER
  } finally {
    readline.close()
  }
}

export async function readSecretFromTerminal(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return readAllStdin()
  }
  process.stderr.write(`${question} `)
  return readHiddenLine()
}

async function readAllStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
  }
  return Buffer.concat(chunks).toString("utf8").trim()
}

function readHiddenLine(): Promise<string> {
  const stdin = process.stdin
  return new Promise((resolve, reject) => {
    let value = ""
    const finish = (outcome: () => void) => {
      stdin.setRawMode(false)
      stdin.pause()
      stdin.off("data", onData)
      process.stderr.write("\n")
      outcome()
    }
    const onData = (chunk: Buffer) => {
      for (const character of chunk.toString("utf8")) {
        if (character === CTRL_C) {
          finish(() => reject(new Error("Input cancelled")))
          return
        }
        if (LINE_ENDINGS.has(character)) {
          finish(() => resolve(value.trim()))
          return
        }
        value = BACKSPACE_CODES.has(character) ? value.slice(0, -1) : value + character
      }
    }
    stdin.setRawMode(true)
    stdin.resume()
    stdin.on("data", onData)
  })
}
