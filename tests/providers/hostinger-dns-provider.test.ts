import { describe, expect, it } from "vitest"
import type { Result } from "@/lib/result"
import {
  createAppSecrets,
  createCredentialResolver,
  createCredentialStore,
} from "@/modules/credentials"
import { createPlan, createRunStore, executePlan } from "@/modules/deployment"
import {
  createHostingerDnsProvider,
  type Change,
  type DnsDesiredState,
  type DnsRecord,
  type HostingerDnsPolicy,
  type ProviderContext,
} from "@/modules/providers"
import {
  createFakeDnsLookup,
  createFakeHostinger,
  HOSTINGER_TOKEN,
  recordSet,
  reply,
} from "../support/fake-hostinger"
import { useTemporaryDirectory } from "../support/fixtures"
import { createInMemoryProviders } from "../support/in-memory-providers"
import { productionDesiredState } from "../deployment/support"

const createDirectory = useTemporaryDirectory()

const TEST_POLICY: HostingerDnsPolicy = {
  retry: { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 5_000 },
  verify: { attempts: 3, intervalMs: 10 },
  authoritative: { attempts: 3, intervalMs: 20 },
  publicResolvers: { attempts: 2, intervalMs: 30 },
}

const ZONE = "acme.dev"

const record = (overrides: Partial<DnsRecord> = {}): DnsRecord => ({
  type: "A",
  name: "shop",
  value: "203.0.113.10",
  ttl: 3600,
  ...overrides,
})

const desiredState = (...records: DnsRecord[]): DnsDesiredState => ({
  zones: [{ zone: ZONE, records }],
})

async function setup(options: { token?: string } = {}) {
  const hostinger = createFakeHostinger()
  const lookup = createFakeDnsLookup(hostinger)
  const delays: number[] = []
  const messages = { info: [] as string[], warn: [] as string[] }
  const provider = createHostingerDnsProvider({
    transport: hostinger.transport,
    lookup,
    sleep: async (milliseconds) => {
      delays.push(milliseconds)
    },
    policy: TEST_POLICY,
  })
  const directory = await createDirectory()
  const env = options.token === undefined ? { HOSTINGER_API_TOKEN: HOSTINGER_TOKEN } : {}
  const context: ProviderContext = {
    environment: "production",
    credentials: createCredentialResolver(env, createCredentialStore(directory)),
    appSecrets: createAppSecrets({}),
    output: {
      info: (message) => messages.info.push(message),
      warn: (message) => messages.warn.push(message),
    },
  }
  return { hostinger, lookup, delays, messages, provider, context, directory }
}

function expectOk<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(result.message)
  }
  return result.data
}

async function planChanges(
  provider: ReturnType<typeof createHostingerDnsProvider>,
  desired: DnsDesiredState,
  context: ProviderContext,
): Promise<Change[]> {
  return expectOk(await provider.plan(desired, context))
}

async function applyAll(
  provider: ReturnType<typeof createHostingerDnsProvider>,
  changes: Change[],
  context: ProviderContext,
): Promise<void> {
  for (const change of changes) {
    expectOk(await provider.apply(change, context))
  }
}

describe("hostinger dns provider: plan", () => {
  it("creates missing records and leaves unrelated records alone", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [
      recordSet("@", "MX", ["10 mx1.hostinger.com."]),
      recordSet("@", "TXT", ["v=spf1 include:_spf.mail.hostinger.com ~all"]),
      recordSet("blog", "A", ["198.51.100.20"]),
    ])
    const changes = await planChanges(
      provider,
      desiredState(record(), record({ type: "CNAME", name: "www", value: "shop.acme.dev" })),
      context,
    )
    expect(changes.map((change) => [change.id, change.destructive])).toEqual([
      ["dns:create:acme.dev/A/shop", false],
      ["dns:create:acme.dev/CNAME/www", false],
    ])
    expect(hostinger.mutations()).toEqual([])
  })

  it("returns no changes against a converged zone, whatever the remote spelling", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [
      recordSet("shop", "A", ["203.0.113.10"]),
      recordSet("WWW", "CNAME", ["Shop.Acme.Dev."]),
      recordSet("v6", "AAAA", ["2001:DB8:0:0:0:0:0:1"]),
    ])
    const changes = await planChanges(
      provider,
      desiredState(
        record(),
        record({ type: "CNAME", name: "www", value: "shop.acme.dev" }),
        record({ type: "AAAA", name: "v6", value: "2001:db8::1" }),
      ),
      context,
    )
    expect(changes).toEqual([])
  })

  it("plans one destructive update for a multi-value record set", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [recordSet("shop", "A", ["198.51.100.7", "198.51.100.8"])])
    const [change, ...rest] = await planChanges(provider, desiredState(record()), context)
    expect(rest).toEqual([])
    expect(change).toMatchObject({ action: "update", destructive: true })
    expect(change?.payload.previous).toHaveLength(2)
  })

  it("plans a TTL change as an update", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [recordSet("shop", "A", ["203.0.113.10"], 14_400)])
    const changes = await planChanges(provider, desiredState(record()), context)
    expect(changes.map((change) => change.action)).toEqual(["update"])
  })

  it("replaces address records with a CNAME through one grouped deletion", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [recordSet("www", "A", ["198.51.100.7", "198.51.100.8"])])
    const changes = await planChanges(
      provider,
      desiredState(record({ type: "CNAME", name: "www", value: "shop.acme.dev" })),
      context,
    )
    expect(changes.map((change) => [change.id, change.destructive])).toEqual([
      ["dns:delete:acme.dev/A/www", true],
      ["dns:create:acme.dev/CNAME/www", false],
    ])
  })

  it.each([
    ["an MX record at a CNAME name", recordSet("www", "MX", ["10 mail.acme.dev."]), "MX"],
    ["an ALIAS at an address name", recordSet("shop", "ALIAS", ["edge.example.net."]), "ALIAS"],
    ["a disabled record", recordSet("shop", "A", ["203.0.113.10"], 3600, true), "disabled"],
    ["a delegated subdomain", recordSet("shop", "NS", ["ns1.other.net."]), "delegate"],
  ])("refuses to plan around %s", async (_label, conflicting, expected) => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [conflicting])
    const desired =
      conflicting.type === "MX"
        ? desiredState(record({ type: "CNAME", name: "www", value: "shop.acme.dev" }))
        : desiredState(record())
    const planned = await provider.plan(desired, context)
    expect(planned.ok).toBe(false)
    expect(!planned.ok && planned.message).toContain(expected)
    expect(hostinger.mutations()).toEqual([])
  })

  it("refuses records below a delegated subdomain", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [recordSet("eu", "NS", ["ns1.other.net."])])
    const planned = await provider.plan(desiredState(record({ name: "api.eu" })), context)
    expect(!planned.ok && planned.message).toContain("eu.acme.dev")
  })

  it("needs no credential and sends no request when no domain is managed", async () => {
    const { hostinger, provider, context } = await setup({ token: "" })
    expect(await provider.plan({ zones: [] }, context)).toEqual({ ok: true, data: [] })
    expect(hostinger.requests).toEqual([])
  })

  it("explains a missing credential without calling Hostinger", async () => {
    const { hostinger, provider, context } = await setup({ token: "" })
    const planned = await provider.plan(desiredState(record()), context)
    expect(!planned.ok && planned.message).toContain("HOSTINGER_API_TOKEN")
    expect(hostinger.requests).toEqual([])
  })

  it("reports a zone that is not in the Hostinger account", async () => {
    const { provider, context } = await setup()
    const planned = await provider.plan(desiredState(record()), context)
    expect(!planned.ok && planned.message).toContain("was not found in the Hostinger account")
  })

  it("rejects a malformed zone response", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.script("GET", reply(200, { unexpected: true }))
    const planned = await provider.plan(desiredState(record()), context)
    expect(!planned.ok && planned.message).toContain("unexpected response")
  })
})

describe("hostinger dns provider: credentials", () => {
  it("sends the token as a bearer header and never exposes it", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [])
    const changes = await planChanges(provider, desiredState(record()), context)
    expect(hostinger.requests[0]?.headers.Authorization).toBe(`Bearer ${HOSTINGER_TOKEN}`)
    expect(JSON.stringify(changes)).not.toContain(HOSTINGER_TOKEN)

    hostinger.script(
      "POST",
      reply(422, {
        message: `Token ${HOSTINGER_TOKEN} cannot write this zone`,
        errors: { zone: [`bad token ${HOSTINGER_TOKEN}`] },
        correlation_id: "corr-422",
      }),
    )
    const applied = await provider.apply(changes[0] as Change, context)
    expect(applied.ok).toBe(false)
    expect(JSON.stringify(applied)).not.toContain(HOSTINGER_TOKEN)
    expect(JSON.stringify(applied)).toContain("[redacted]")
  })

  it("does not retry a rejected token", async () => {
    const { hostinger, provider, context, delays } = await setup()
    hostinger.script("GET", reply(401, { message: "Unauthenticated.", correlation_id: "c-1" }))
    const planned = await provider.plan(desiredState(record()), context)
    expect(!planned.ok && planned.message).toContain("rejected the API token")
    expect(!planned.ok && planned.message).toContain("c-1")
    expect(hostinger.requests).toHaveLength(1)
    expect(delays).toEqual([])
  })
})

describe("hostinger dns provider: retries", () => {
  it("honours Retry-After on 429 and succeeds", async () => {
    const { hostinger, provider, context, delays } = await setup()
    hostinger.zones.set(ZONE, [])
    hostinger.script("GET", reply(429, { message: "Too Many Requests" }, { "retry-after": "2" }))
    expect((await provider.plan(desiredState(record()), context)).ok).toBe(true)
    expect(delays).toEqual([2_000])
  })

  it("backs off exponentially on transient errors, then gives up", async () => {
    const { hostinger, provider, context, delays } = await setup()
    hostinger.script("GET", reply(500), reply(502), reply(503))
    const planned = await provider.plan(desiredState(record()), context)
    expect(!planned.ok && planned.message).toContain("after 3 attempt(s)")
    expect(delays).toEqual([100, 200])
    expect(hostinger.requests).toHaveLength(3)
  })

  it("retries network failures on reads", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [])
    hostinger.script("GET", new Error("socket hang up"))
    expect((await provider.plan(desiredState(record()), context)).ok).toBe(true)
  })

  it("does not repeat a non-idempotent create after a server error", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [])
    const [change] = await planChanges(provider, desiredState(record()), context)
    hostinger.script("PUT", reply(500, { message: "boom" }))
    const applied = await provider.apply(change as Change, context)
    expect(applied.ok).toBe(false)
    expect(hostinger.mutations()).toHaveLength(1)

    expectOk(await provider.apply(change as Change, context))
    expect(hostinger.zones.get(ZONE)).toEqual([recordSet("shop", "A", ["203.0.113.10"])])
  })

  it("retries a create that was rate limited", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [])
    const [change] = await planChanges(provider, desiredState(record()), context)
    hostinger.script("PUT", reply(429))
    expectOk(await provider.apply(change as Change, context))
    expect(hostinger.mutations()).toHaveLength(2)
  })
})

describe("hostinger dns provider: apply", () => {
  it("validates, creates with overwrite off, verifies and checks propagation", async () => {
    const { hostinger, lookup, provider, context, messages } = await setup()
    const unrelated = [
      recordSet("@", "MX", ["10 mx1.hostinger.com."]),
      recordSet("blog", "A", ["198.51.100.20"]),
    ]
    hostinger.zones.set(ZONE, structuredClone(unrelated))
    const changes = await planChanges(
      provider,
      desiredState(record({ type: "CNAME", name: "www", value: "shop.acme.dev" })),
      context,
    )
    await applyAll(provider, changes, context)

    const calls = hostinger.requests.map((request) => request.method)
    expect(calls).toEqual(["GET", "GET", "POST", "PUT", "GET"])
    const put = hostinger.requests.find((request) => request.method === "PUT")
    expect(JSON.parse(put?.body ?? "")).toEqual({
      overwrite: false,
      zone: [{ name: "www", type: "CNAME", ttl: 3600, records: [{ content: "shop.acme.dev." }] }],
    })
    expect(hostinger.zones.get(ZONE)).toEqual([
      ...unrelated,
      recordSet("www", "CNAME", ["shop.acme.dev."]),
    ])
    expect(lookup.queries.filter((query) => query.name === "www.acme.dev")).toHaveLength(4)
    expect(messages.info.join("\n")).toContain("ns1.dns-parking.com")
    expect(messages.info.join("\n")).toContain("Google, Cloudflare")
    expect(messages.warn).toEqual([])
  })

  it("replaces only the managed record set on update", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [
      recordSet("shop", "A", ["198.51.100.7"]),
      recordSet("shop", "TXT", ["keep-me"]),
    ])
    const changes = await planChanges(provider, desiredState(record()), context)
    await applyAll(provider, changes, context)
    const put = hostinger.requests.find((request) => request.method === "PUT")
    expect(JSON.parse(put?.body ?? "").overwrite).toBe(true)
    expect(hostinger.zones.get(ZONE)).toEqual([
      recordSet("shop", "TXT", ["keep-me"]),
      recordSet("shop", "A", ["203.0.113.10"]),
    ])
  })

  it("deletes a conflicting record set by name and type only", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [
      recordSet("www", "A", ["198.51.100.7"]),
      recordSet("api", "A", ["198.51.100.7"]),
    ])
    const changes = await planChanges(
      provider,
      desiredState(record({ type: "CNAME", name: "www", value: "shop.acme.dev" })),
      context,
    )
    await applyAll(provider, changes, context)
    const deletion = hostinger.requests.find((request) => request.method === "DELETE")
    expect(JSON.parse(deletion?.body ?? "")).toEqual({ filters: [{ name: "www", type: "A" }] })
    expect(hostinger.zones.get(ZONE)).toEqual([
      recordSet("api", "A", ["198.51.100.7"]),
      recordSet("www", "CNAME", ["shop.acme.dev."]),
    ])
  })

  it("is idempotent: applying the same changes again mutates nothing", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [recordSet("www", "A", ["198.51.100.7"])])
    const changes = await planChanges(
      provider,
      desiredState(record({ type: "CNAME", name: "www", value: "shop.acme.dev" })),
      context,
    )
    await applyAll(provider, changes, context)
    const mutationCount = hostinger.mutations().length
    await applyAll(provider, changes, context)
    expect(hostinger.mutations()).toHaveLength(mutationCount)
    expect(
      await planChanges(
        provider,
        desiredState(record({ type: "CNAME", name: "www", value: "shop.acme.dev" })),
        context,
      ),
    ).toEqual([])
  })

  it("refuses an update when the remote record changed after approval", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [recordSet("shop", "A", ["198.51.100.7"])])
    const [change] = await planChanges(provider, desiredState(record()), context)
    hostinger.zones.set(ZONE, [recordSet("shop", "A", ["192.0.2.99"])])
    const applied = await provider.apply(change as Change, context)
    expect(!applied.ok && applied.message).toContain("changed after the plan")
    expect(hostinger.mutations()).toEqual([])
  })

  it("refuses a create when someone else created the record meanwhile", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [])
    const [change] = await planChanges(provider, desiredState(record()), context)
    hostinger.zones.set(ZONE, [recordSet("shop", "A", ["192.0.2.99"])])
    const applied = await provider.apply(change as Change, context)
    expect(!applied.ok && applied.message).toContain("changed after the plan")
    expect(hostinger.mutations()).toEqual([])
  })

  it("refuses a delete when the record set gained values after approval", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [recordSet("www", "A", ["198.51.100.7"])])
    const [deletion] = await planChanges(
      provider,
      desiredState(record({ type: "CNAME", name: "www", value: "shop.acme.dev" })),
      context,
    )
    hostinger.zones.set(ZONE, [recordSet("www", "A", ["198.51.100.7", "198.51.100.9"])])
    const applied = await provider.apply(deletion as Change, context)
    expect(!applied.ok && applied.message).toContain("changed after the plan")
    expect(hostinger.mutations()).toEqual([])
  })

  it("refuses a create when a conflicting record appeared", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [])
    const [change] = await planChanges(
      provider,
      desiredState(record({ type: "CNAME", name: "www", value: "shop.acme.dev" })),
      context,
    )
    hostinger.zones.set(ZONE, [recordSet("www", "MX", ["10 mail.acme.dev."])])
    const applied = await provider.apply(change as Change, context)
    expect(!applied.ok && applied.message).toContain("cannot coexist")
    expect(hostinger.mutations()).toEqual([])
  })

  it("stops before mutating when Hostinger validation fails", async () => {
    const { hostinger, provider, context } = await setup()
    hostinger.zones.set(ZONE, [])
    const [change] = await planChanges(provider, desiredState(record()), context)
    hostinger.script(
      "POST",
      reply(422, {
        message: "The content is invalid.",
        errors: { "zone.0.records.0.content": ["invalid"] },
      }),
    )
    const applied = await provider.apply(change as Change, context)
    expect(applied).toMatchObject({
      ok: false,
      fieldErrors: { "zone.0.records.0.content": ["invalid"] },
    })
    expect(hostinger.mutations()).toEqual([])
  })

  it("rejects an invalid change payload before any request", async () => {
    const { hostinger, provider, context } = await setup()
    const forged: Change = {
      id: "dns:create:acme.dev/A/shop",
      provider: "dns",
      action: "create",
      resource: "acme.dev/A/shop",
      summary: "forged",
      destructive: false,
      payload: { zone: ZONE, record: { type: "A", name: "shop", value: "not-an-ip", ttl: 3600 } },
    }
    const applied = await provider.apply(forged, context)
    expect(applied).toMatchObject({
      ok: false,
      fieldErrors: { "payload.record.value": expect.any(Array) },
    })
    expect(hostinger.requests).toEqual([])
  })

  it("fails when Hostinger accepts a change that never shows up", async () => {
    const { hostinger, provider, context, delays } = await setup()
    hostinger.zones.set(ZONE, [])
    const [change] = await planChanges(provider, desiredState(record()), context)
    hostinger.ignoreMutations = true
    const applied = await provider.apply(change as Change, context)
    expect(!applied.ok && applied.message).toContain("after 3 check(s)")
    expect(delays).toEqual([10, 10])
  })
})

describe("hostinger dns provider: propagation", () => {
  it("fails when the authoritative nameservers never serve the record", async () => {
    const { hostinger, lookup, provider, context, delays } = await setup()
    hostinger.zones.set(ZONE, [])
    lookup.authoritativeAnswer = ["198.51.100.7"]
    const [change] = await planChanges(provider, desiredState(record()), context)
    const applied = await provider.apply(change as Change, context)
    expect(!applied.ok && applied.message).toContain("authoritative nameservers do not serve")
    expect(!applied.ok && applied.message).toContain("ns1.dns-parking.com: 198.51.100.7")
    expect(delays).toEqual([20, 20])

    lookup.authoritativeAnswer = undefined
    expectOk(await provider.apply(change as Change, context))
    expect(hostinger.mutations()).toHaveLength(1)
  })

  it("warns, without failing, while public resolvers still serve a cached answer", async () => {
    const { hostinger, lookup, provider, context, messages } = await setup()
    hostinger.zones.set(ZONE, [recordSet("shop", "A", ["198.51.100.7"])])
    lookup.publicAnswer = ["198.51.100.7"]
    const changes = await planChanges(provider, desiredState(record()), context)
    await applyAll(provider, changes, context)
    expect(messages.warn).toHaveLength(2)
    expect(messages.warn[0]).toContain("Google: 198.51.100.7")
    expect(messages.warn[1]).toContain("Cloudflare: 198.51.100.7")
    const publicQueries = lookup.queries.filter((query) =>
      query.servers?.some((server) => server === "8.8.8.8" || server === "1.1.1.1"),
    )
    expect(publicQueries.length).toBe(4)
  })

  it("fails when the zone nameservers cannot be looked up", async () => {
    const { hostinger, lookup, provider, context } = await setup()
    hostinger.zones.set(ZONE, [])
    lookup.nameserverFailure = new Error("queryNs ETIMEOUT acme.dev")
    const [change] = await planChanges(provider, desiredState(record()), context)
    const applied = await provider.apply(change as Change, context)
    expect(!applied.ok && applied.message).toContain("ETIMEOUT")
  })
})

describe("hostinger dns provider through the engine", () => {
  it("plans, waits for approval, applies, and converges", async () => {
    const { hostinger, provider, context, directory } = await setup()
    hostinger.zones.set(ZONE, [
      recordSet("@", "MX", ["10 mx1.hostinger.com."]),
      recordSet("www", "A", ["198.51.100.7"]),
    ])
    const memory = createInMemoryProviders()
    const providers = { ...memory.providers, dns: provider }
    const store = createRunStore(directory)

    const plan = expectOk(await createPlan(providers, productionDesiredState(), context))
    const dnsChanges = plan.changes.filter((change) => change.provider === "dns")
    expect(dnsChanges.map((change) => [change.action, change.destructive])).toEqual([
      ["create", false],
      ["delete", true],
      ["create", false],
    ])

    const declined = expectOk(
      await executePlan({ plan, providers, context, store, approve: async () => false }),
    )
    expect(declined.outcome).toBe("approval-declined")
    expect(hostinger.mutations()).toEqual([])

    const applied = expectOk(
      await executePlan({ plan, providers, context, store, approve: async () => true }),
    )
    expect(applied.outcome).toBe("applied")
    expect(hostinger.zones.get(ZONE)).toEqual([
      recordSet("@", "MX", ["10 mx1.hostinger.com."]),
      recordSet("shop", "A", ["203.0.113.10"]),
      recordSet("www", "CNAME", ["shop.acme.dev."]),
    ])

    const replanned = expectOk(await createPlan(providers, productionDesiredState(), context))
    expect(replanned.changes.filter((change) => change.provider === "dns")).toEqual([])
  })
})
