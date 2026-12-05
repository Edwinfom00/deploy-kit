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
      url: "https://dokploy.acme.dev",
      project: "shop",
      environment: "production",
      application: "shop-production",
      serverId: null,
      image: { registry: "ghcr.io", repository: "acme/shop", tag: "latest", username: "acme" },
      port: 3000,
      https: true,
      secretNames: ["DATABASE_URL"],
    })
    expect(desired.dokploy.domains).toEqual([
      {
        host: "shop.acme.dev",
        zone: "acme.dev",
        record: { type: "A", name: "shop", value: "203.0.113.10", ttl: 3600 },
      },
      {
        host: "www.acme.dev",
        zone: "acme.dev",
        record: { type: "CNAME", name: "www", value: "shop.acme.dev", ttl: 3600 },
      },
    ])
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
