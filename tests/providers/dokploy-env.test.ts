import { describe, expect, it } from "vitest"
import { formatEnvLine, mergeEnv, parseEnv } from "@/modules/providers"

describe("parseEnv", () => {
  it("reads dotenv assignments, quotes, exports and comments", () => {
    const parsed = parseEnv(
      [
        "# comment",
        "PLAIN=value with spaces  # trailing comment",
        "export EXPORTED=yes",
        "SINGLE='keep # this'",
        'DOUBLE="line one\nline two"',
        'MULTI="first',
        'second"',
        "EMPTY=",
        "not an assignment",
      ].join("\r\n"),
    )
    expect(Object.fromEntries(parsed)).toEqual({
      PLAIN: "value with spaces",
      EXPORTED: "yes",
      SINGLE: "keep # this",
      DOUBLE: "line one\nline two",
      MULTI: "first\nsecond",
      EMPTY: "",
    })
  })

  it("treats a missing env as empty", () => {
    expect(parseEnv(null).size).toBe(0)
  })
})

describe("mergeEnv", () => {
  it("replaces managed keys in place and keeps every other line untouched", () => {
    const remote =
      '# shared\nNODE_ENV=staging\nUNMANAGED=keep\n\nMULTI="a\nb"\nNODE_ENV=duplicate\n'
    const merged = mergeEnv(
      remote,
      new Map([
        ["NODE_ENV", "production"],
        ["MULTI", "single"],
        ["NEW_KEY", "added"],
      ]),
    )
    expect(merged).toBe(
      "# shared\nNODE_ENV=production\nUNMANAGED=keep\n\nMULTI=single\nNODE_ENV=production\nNEW_KEY=added",
    )
  })

  it("round-trips values that need quoting", () => {
    const values = new Map([
      ["HASH", "a#b"],
      ["QUOTE", "it's"],
      ["LINES", "one\ntwo"],
      ["PADDED", " padded "],
      ["MIXED", 'it\'s "mixed"\nvalue'],
    ])
    expect(Object.fromEntries(parseEnv(mergeEnv("", values)))).toEqual(Object.fromEntries(values))
  })

  it("formats plain values without quotes", () => {
    expect(formatEnvLine("PORT", "3000")).toBe("PORT=3000")
  })
})
