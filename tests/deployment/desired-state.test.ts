import { describe, expect, it } from "vitest"
import { productionDesiredState } from "./support"

describe("buildDesiredState", () => {
  it("derives every provider's desired state from the configuration", () => {
    const desired = productionDesiredState()
    expect(desired.ghcr).toEqual({ image: "ghcr.io/acme/shop" })
    expect(desired.github).toMatchObject({
      repository: "acme/shop",
      branch: "main",
      actionsSecrets: ["DOKPLOY_API_TOKEN"],
    })
    expect(desired.dokploy).toMatchObject({
      project: "shop",
      application: "shop-production",
      port: 3000,
      secretNames: ["DATABASE_URL"],
      domains: ["shop.acme.dev", "www.acme.dev"],
    })
    expect(desired.dns.zones).toEqual([
      {
        zone: "acme.dev",
        records: [
          { type: "A", name: "shop", value: "203.0.113.10", ttl: 3600 },
          { type: "CNAME", name: "www", value: "shop.acme.dev", ttl: 3600 },
        ],
      },
    ])
  })
})
