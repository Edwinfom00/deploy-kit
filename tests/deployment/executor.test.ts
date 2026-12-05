import { describe, expect, it, vi } from "vitest"
import { createPlan, createRunStore, executePlan, type Plan } from "@/modules/deployment"
import { useTemporaryDirectory } from "../support/fixtures"
import { createInMemoryProviders } from "../support/in-memory-providers"
import { productionDesiredState, providerContext } from "./support"

const createDirectory = useTemporaryDirectory()

async function setup() {
  const directory = await createDirectory()
  const memory = createInMemoryProviders()
  const context = providerContext(directory)
  const store = createRunStore(directory)
  const planFor = async (): Promise<Plan> => {
    const plan = await createPlan(memory.providers, productionDesiredState(), context)
    if (!plan.ok) throw new Error(plan.message)
    return plan.data
  }
  return { memory, context, store, planFor }
}

describe("executePlan", () => {
  it("applies every change and records a completed run", async () => {
    const { memory, context, store, planFor } = await setup()
    const plan = await planFor()
    const result = await executePlan({
      plan,
      providers: memory.providers,
      context,
      store,
      approve: async () => true,
    })
    expect(result.ok && result.data.outcome).toBe("applied")
    expect(memory.applied).toHaveLength(plan.changes.length)
    const saved = await store.load("production")
    expect(saved.ok && saved.data?.status).toBe("completed")
  })

  it("applies nothing when destructive changes are not approved", async () => {
    const { memory, context, store, planFor } = await setup()
    memory.dnsRecords.set("acme.dev", [
      { type: "A", name: "shop", value: "198.51.100.7", ttl: 3600 },
    ])
    const approve = vi.fn(async () => false)
    const result = await executePlan({
      plan: await planFor(),
      providers: memory.providers,
      context,
      store,
      approve,
    })
    expect(result.ok && result.data.outcome).toBe("approval-declined")
    expect(approve).toHaveBeenCalledWith([
      expect.objectContaining({ action: "update", destructive: true }),
    ])
    expect(memory.applied).toEqual([])
    expect(await store.load("production")).toEqual({ ok: true, data: undefined })
  })

  it("does not ask for approval when nothing is destructive", async () => {
    const { memory, context, store, planFor } = await setup()
    const approve = vi.fn(async () => false)
    const result = await executePlan({
      plan: await planFor(),
      providers: memory.providers,
      context,
      store,
      approve,
    })
    expect(result.ok && result.data.outcome).toBe("applied")
    expect(approve).not.toHaveBeenCalled()
  })

  it("persists a failed step and resumes without re-applying completed steps", async () => {
    const { memory, context, store, planFor } = await setup()
    const plan = await planFor()
    const failing = plan.changes[2]?.id ?? ""
    memory.failOn.add(failing)

    const first = await executePlan({
      plan,
      providers: memory.providers,
      context,
      store,
      approve: async () => true,
    })
    expect(first.ok).toBe(false)
    expect(memory.applied.map((change) => change.id)).toEqual(
      plan.changes.slice(0, 2).map((change) => change.id),
    )

    const interrupted = await store.load("production")
    if (!interrupted.ok || !interrupted.data) throw new Error("run state missing")
    expect(interrupted.data.status).toBe("failed")
    expect(interrupted.data.steps[failing]).toMatchObject({ status: "failed" })

    memory.failOn.clear()
    memory.applied.length = 0
    const resumed = await executePlan({
      plan,
      providers: memory.providers,
      context,
      store,
      approve: async () => true,
      previous: interrupted.data,
    })
    expect(resumed.ok).toBe(true)
    if (!resumed.ok || resumed.data.outcome !== "applied") return
    expect(resumed.data.state.runId).toBe(interrupted.data.runId)
    expect(resumed.data.skipped).toEqual(plan.changes.slice(0, 2).map((change) => change.id))
    expect(memory.applied.map((change) => change.id)).toEqual(
      plan.changes.slice(2).map((change) => change.id),
    )
  })

  it("starts a fresh run when the plan changed since the interruption", async () => {
    const { memory, context, store, planFor } = await setup()
    const plan = await planFor()
    memory.failOn.add(plan.changes[0]?.id ?? "")
    await executePlan({
      plan,
      providers: memory.providers,
      context,
      store,
      approve: async () => true,
    })
    const interrupted = await store.load("production")
    if (!interrupted.ok || !interrupted.data) throw new Error("run state missing")

    memory.failOn.clear()
    const changedPlan = { ...plan, fingerprint: "different" }
    const result = await executePlan({
      plan: changedPlan,
      providers: memory.providers,
      context,
      store,
      approve: async () => true,
      previous: interrupted.data,
    })
    expect(result.ok && result.data.outcome === "applied" && result.data.state.runId).not.toBe(
      interrupted.data.runId,
    )
  })

  it("reports an empty plan as up to date", async () => {
    const { memory, context, store } = await setup()
    const result = await executePlan({
      plan: { environment: "production", fingerprint: "empty", changes: [] },
      providers: memory.providers,
      context,
      store,
      approve: async () => true,
    })
    expect(result.ok && result.data.outcome).toBe("up-to-date")
  })
})
