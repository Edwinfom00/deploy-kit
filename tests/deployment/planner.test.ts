import { describe, expect, it } from "vitest"
import { succeed } from "@/lib/result"
import { createPlan, enforceDestructiveDnsPolicy } from "@/modules/deployment"
import { createChange, createProviders } from "@/modules/providers"
import { useTemporaryDirectory } from "../support/fixtures"
import { createInMemoryProviders } from "../support/in-memory-providers"
import { productionDesiredState, providerContext } from "./support"

const createDirectory = useTemporaryDirectory()

describe("createPlan", () => {
  it("orders changes by provider and fingerprints them deterministically", async () => {
    const context = providerContext(await createDirectory())
    const first = await createPlan(
      createInMemoryProviders().providers,
      productionDesiredState(),
      context,
    )
    const second = await createPlan(
      createInMemoryProviders().providers,
      productionDesiredState(),
      context,
    )
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    expect(first.data.changes.map((change) => change.provider)).toEqual([
      "ghcr",
      "github",
      "dokploy",
      "dns",
      "dns",
    ])
    expect(first.data.fingerprint).toBe(second.data.fingerprint)
  })

  it("forces DNS updates to be destructive even if a provider forgets", async () => {
    const { providers } = createInMemoryProviders()
    providers.dns = {
      id: "dns",
      plan: async () =>
        succeed([
          createChange({
            provider: "dns",
            action: "update",
            resource: "acme.dev/A/shop",
            summary: "Update",
            destructive: false,
            payload: {},
          }),
        ]),
      apply: async () => succeed(),
    }
    const plan = await createPlan(
      providers,
      productionDesiredState(),
      providerContext(await createDirectory()),
    )
    expect(plan.ok && plan.data.changes.at(-1)?.destructive).toBe(true)
  })

  it("runs finalize changes after every provider's provision changes", async () => {
    const { providers } = createInMemoryProviders()
    const dokployPlan = providers.dokploy.plan
    providers.dokploy = {
      ...providers.dokploy,
      plan: async (desired, context) => {
        const planned = await dokployPlan(desired, context)
        if (!planned.ok) return planned
        return succeed([
          createChange({
            provider: "dokploy",
            action: "update",
            resource: "https/shop.acme.dev",
            summary: "Enable HTTPS",
            destructive: false,
            stage: "finalize",
            payload: {},
          }),
          ...planned.data,
        ])
      },
    }
    const plan = await createPlan(
      providers,
      productionDesiredState(),
      providerContext(await createDirectory()),
    )
    expect(plan.ok && plan.data.changes.map((change) => change.id)).toEqual([
      "ghcr:create:ghcr.io/acme/shop",
      "github:create:acme/shop",
      "dokploy:create:shop-production",
      "dns:create:acme.dev/A/shop",
      "dns:create:acme.dev/CNAME/www",
      "dokploy:update:https/shop.acme.dev",
    ])
  })

  it("leaves non-DNS changes untouched by the DNS policy", () => {
    const change = createChange({
      provider: "dokploy",
      action: "delete",
      resource: "app",
      summary: "Delete",
      destructive: false,
      payload: {},
    })
    expect(enforceDestructiveDnsPolicy(change)).toBe(change)
  })

  it("surfaces unimplemented providers as a failure, not an exception", async () => {
    const plan = await createPlan(
      createProviders(),
      productionDesiredState(),
      providerContext(await createDirectory()),
    )
    expect(plan.ok).toBe(false)
    if (plan.ok) return
    expect(plan.message).toContain("ghcr")
  })

  it("converts a thrown provider error into a failure", async () => {
    const { providers } = createInMemoryProviders()
    providers.github = {
      id: "github",
      plan: async () => {
        throw new Error("network down")
      },
      apply: async () => succeed(),
    }
    const plan = await createPlan(
      providers,
      productionDesiredState(),
      providerContext(await createDirectory()),
    )
    expect(plan.ok).toBe(false)
    if (plan.ok) return
    expect(plan.message).toContain("network down")
  })
})
