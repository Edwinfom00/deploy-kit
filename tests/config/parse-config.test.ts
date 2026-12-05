import { describe, expect, it } from "vitest"
import { parseConfig, selectEnvironment } from "@/modules/config"
import { VALID_CONFIG_YAML } from "../support/fixtures"

describe("parseConfig", () => {
  it("accepts a valid configuration and applies defaults", () => {
    const parsed = parseConfig(VALID_CONFIG_YAML, "deploy-kit.yaml")
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.data.github).toEqual({ workflow: ".github/workflows/deploy.yml", branch: "main" })
    expect(parsed.data.dns).toEqual({ provider: "hostinger", ttl: 3600 })
    expect(parsed.data.registry.provider).toBe("ghcr")
    expect(parsed.data.environments.production?.app).toMatchObject({ tag: "latest", https: true })
  })

  it("rejects an image tag Docker would refuse", () => {
    const parsed = parseConfig(
      VALID_CONFIG_YAML.replace("      port: 3000", "      port: 3000\n      tag: -bad:tag"),
      "deploy-kit.yaml",
    )
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.fieldErrors?.["environments.production.app.tag"]?.[0]).toContain("Docker tag")
  })

  it("reports invalid YAML without throwing", () => {
    const parsed = parseConfig("version: [1", "deploy-kit.yaml")
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.message).toContain("not valid YAML")
  })

  it("rejects unknown keys so secrets cannot hide in the file", () => {
    const parsed = parseConfig(`${VALID_CONFIG_YAML}apiToken: abc\n`, "deploy-kit.yaml")
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.fieldErrors?.["(root)"]?.[0]).toMatch(/apiToken/)
  })

  it("rejects a host outside its zone", () => {
    const parsed = parseConfig(
      VALID_CONFIG_YAML.replace("host: shop.acme.dev", "host: shop.other.dev"),
      "deploy-kit.yaml",
    )
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(Object.keys(parsed.fieldErrors ?? {})).toContain(
      "environments.production.domains.0.host",
    )
  })

  it("rejects an apex domain that targets a hostname", () => {
    const parsed = parseConfig(
      VALID_CONFIG_YAML.replace("host: www.acme.dev", "host: acme.dev"),
      "deploy-kit.yaml",
    )
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(Object.keys(parsed.fieldErrors ?? {})).toContain(
      "environments.production.domains.1.target",
    )
  })

  it("rejects a variable declared both as env and secret", () => {
    const parsed = parseConfig(
      VALID_CONFIG_YAML.replace("NODE_ENV: production", "DATABASE_URL: inline"),
      "deploy-kit.yaml",
    )
    expect(parsed.ok).toBe(false)
  })
})

describe("selectEnvironment", () => {
  const config = (() => {
    const parsed = parseConfig(VALID_CONFIG_YAML, "deploy-kit.yaml")
    if (!parsed.ok) throw new Error(parsed.message)
    return parsed.data
  })()

  it("defaults to the only environment", () => {
    const selected = selectEnvironment(config, undefined)
    expect(selected.ok && selected.data.name).toBe("production")
  })

  it("requires a choice when several environments exist", () => {
    const production = config.environments.production
    if (!production) throw new Error("missing fixture environment")
    const selected = selectEnvironment(
      { ...config, environments: { production, staging: production } },
      undefined,
    )
    expect(selected.ok).toBe(false)
  })

  it("rejects an unknown environment", () => {
    const selected = selectEnvironment(config, "staging")
    expect(selected.ok).toBe(false)
  })
})
