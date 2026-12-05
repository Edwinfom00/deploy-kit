import {
  ENV_ASSIGNMENT_PATTERN,
  ENV_INLINE_COMMENT_PATTERN,
  ENV_NEEDS_QUOTES_PATTERN,
} from "@/modules/providers/constants/dokploy"

type EnvEntry =
  { kind: "assignment"; key: string; value: string; raw: string } | { kind: "other"; raw: string }

const LINE_BREAK = "\n"
const QUOTES = ["'", '"', "`"] as const

export function parseEnv(text: string | null | undefined): Map<string, string> {
  const values = new Map<string, string>()
  for (const entry of tokenizeEnv(text ?? "")) {
    if (entry.kind === "assignment") {
      values.set(entry.key, entry.value)
    }
  }
  return values
}

export function mergeEnv(
  text: string | null | undefined,
  updates: ReadonlyMap<string, string>,
): string {
  const entries = tokenizeEnv(text ?? "")
  const written = new Set<string>()
  const lines = entries.map((entry) => {
    const value = entry.kind === "assignment" ? updates.get(entry.key) : undefined
    if (entry.kind === "other" || value === undefined) {
      return entry.raw
    }
    written.add(entry.key)
    return formatEnvLine(entry.key, value)
  })
  const appended = [...updates]
    .filter(([key]) => !written.has(key))
    .map(([key, value]) => formatEnvLine(key, value))
  if (appended.length === 0) {
    return lines.join(LINE_BREAK)
  }
  const kept = lines.at(-1) === "" ? lines.slice(0, -1) : lines
  return [...kept, ...appended].join(LINE_BREAK)
}

function tokenizeEnv(text: string): EnvEntry[] {
  const lines = text.replaceAll("\r\n", LINE_BREAK).split(LINE_BREAK)
  const entries: EnvEntry[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ""
    const match = ENV_ASSIGNMENT_PATTERN.exec(line)
    if (!match?.[1]) {
      entries.push({ kind: "other", raw: line })
      continue
    }
    const key = match[1]
    let rest = (match[2] ?? "").trimStart()
    const quote = QUOTES.find((candidate) => rest.startsWith(candidate))
    const raw = [line]
    if (quote !== undefined) {
      while (!closesQuote(rest, quote) && index + 1 < lines.length) {
        index += 1
        raw.push(lines[index] ?? "")
        rest = `${rest}${LINE_BREAK}${lines[index] ?? ""}`
      }
    }
    entries.push({
      kind: "assignment",
      key,
      value: unquote(rest, quote),
      raw: raw.join(LINE_BREAK),
    })
  }
  return entries
}

function closesQuote(rest: string, quote: string): boolean {
  return rest.length > 1 && rest.indexOf(quote, 1) !== -1
}

function unquote(rest: string, quote: string | undefined): string {
  if (quote === undefined) {
    return stripInlineComment(rest).trim()
  }
  const end = rest.indexOf(quote, 1)
  const inner = end === -1 ? rest.slice(1) : rest.slice(1, end)
  return quote === '"' ? inner.replaceAll("\\n", LINE_BREAK).replaceAll("\\r", "\r") : inner
}

function stripInlineComment(value: string): string {
  const comment = value.search(ENV_INLINE_COMMENT_PATTERN)
  return comment === -1 ? value : value.slice(0, comment)
}

export function formatEnvLine(key: string, value: string): string {
  if (!ENV_NEEDS_QUOTES_PATTERN.test(value) && value.trim() === value) {
    return `${key}=${value}`
  }
  if (!value.includes("'") && !value.includes(LINE_BREAK)) {
    return `${key}='${value}'`
  }
  if (!value.includes('"')) {
    return `${key}="${value.replaceAll(LINE_BREAK, "\\n")}"`
  }
  return `${key}=\`${value}\``
}
