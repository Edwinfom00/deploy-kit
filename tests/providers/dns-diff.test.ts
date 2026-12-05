import { describe, expect, it } from "vitest"
import { diffDnsZone, toRecordName, type DnsRecord } from "@/modules/providers"

const record = (overrides: Partial<DnsRecord>): DnsRecord => ({
  type: "A",
  name: "app",
  value: "203.0.113.10",
  ttl: 3600,
  ...overrides,
})

describe("diffDnsZone", () => {
  it("creates missing records as non-destructive changes", () => {
    const changes = diffDnsZone("acme.dev", [record({})], [])
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({
      action: "create",
      destructive: false,
      id: "dns:create:acme.dev/A/app",
    })
  })

  it("is idempotent when the record already matches", () => {
    expect(diffDnsZone("acme.dev", [record({})], [record({})])).toEqual([])
  })

  it("marks value changes as destructive updates", () => {
    const changes = diffDnsZone("acme.dev", [record({})], [record({ value: "198.51.100.7" })])
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ action: "update", destructive: true })
    expect(changes[0]?.summary).toContain("198.51.100.7")
  })

  it("deletes records that conflict with a CNAME", () => {
    const changes = diffDnsZone(
      "acme.dev",
      [record({ type: "CNAME", name: "www", value: "app.acme.dev" })],
      [record({ name: "www" }), record({ name: "www", type: "TXT", value: "verify" })],
    )
    expect(changes.map((change) => [change.action, change.destructive])).toEqual([
      ["delete", true],
      ["delete", true],
      ["create", false],
    ])
  })

  it("groups conflicting values of one type into a single deletion", () => {
    const changes = diffDnsZone(
      "acme.dev",
      [record({ type: "CNAME", name: "www", value: "app.acme.dev" })],
      [record({ name: "www" }), record({ name: "www", value: "198.51.100.8" })],
    )
    expect(changes.map((change) => change.id)).toEqual([
      "dns:delete:acme.dev/A/www",
      "dns:create:acme.dev/CNAME/www",
    ])
    expect(changes[0]?.payload.records).toHaveLength(2)
    expect(changes[0]?.summary).toContain("203.0.113.10, 198.51.100.8")
  })

  it("leaves unrelated records alone", () => {
    expect(
      diffDnsZone("acme.dev", [record({})], [record({ name: "mail", type: "TXT" })]),
    ).toHaveLength(1)
  })
})

describe("toRecordName", () => {
  it("maps hosts to zone-relative names", () => {
    expect(toRecordName("acme.dev", "acme.dev")).toBe("@")
    expect(toRecordName("acme.dev", "api.eu.acme.dev")).toBe("api.eu")
  })
})
