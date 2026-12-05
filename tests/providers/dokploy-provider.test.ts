import { describe, expect, it } from "vitest"
import type { Result } from "@/lib/result"
import {
  createAppSecrets,
  createCredentialResolver,
  createCredentialStore,
} from "@/modules/credentials"
import { createPlan, createRunStore, executePlan } from "@/modules/deployment"
import {
  createDokployProvider,
  createHostingerDnsProvider,
  createOciRegistry,
  type Change,
  type DokployDesiredState,
  type DokployPolicy,
  type ProviderContext,
} from "@/modules/providers"
import {
  bodyOf,
  createFakeDokploy,
  createFakeRegistry,
  DOKPLOY_TOKEN,
  DOKPLOY_URL,
  GHCR_TOKEN,
  procedureOf,
  reply,
  routeTransports,
  type FakeDokploy,
} from "../support/fake-dokploy"
import {
  createFakeDnsLookup,
  createFakeHostinger,
  HOSTINGER_TOKEN,
  recordSet,
} from "../support/fake-hostinger"
import { useTemporaryDirectory } from "../support/fixtures"
import { createInMemoryProviders } from "../support/in-memory-providers"
import { productionDesiredState } from "../deployment/support"

const createDirectory = useTemporaryDirectory()

const TEST_POLICY: DokployPolicy = {
  retry: { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 5_000 },
  verify: { attempts: 3, intervalMs: 10 },
  deployment: { attempts: 6, intervalMs: 50 },
  dnsReadiness: {
    authoritative: { attempts: 2, intervalMs: 20 },
    publicResolvers: { attempts: 1, intervalMs: 30 },
  },
}

const DATABASE_URL = "postgres://shop:s3cr3t-db-pass@db.internal:5432/shop"
const ROTATED_DATABASE_URL = "postgres://shop:r0tated-pass@db.internal:5432/shop"
const IMAGE = "ghcr.io/acme/shop:latest"

type SetupOptions = {
  dokployToken?: string | null
  ghcrToken?: string | null
  env?: Record<string, string>
  dnsReady?: boolean
}

async function setup(options: SetupOptions = {}) {
  const dokploy = createFakeDokploy()
  const registry = createFakeRegistry()
  const hostinger = createFakeHostinger()
  if (options.dnsReady ?? true) {
    hostinger.zones.set("acme.dev", [
      recordSet("shop", "A", ["203.0.113.10"]),
      recordSet("www", "CNAME", ["shop.acme.dev."]),
    ])
  } else {
    hostinger.zones.set("acme.dev", [])
  }
  registry.images.add("acme/shop:latest")
  const lookup = createFakeDnsLookup(hostinger)
  const delays: number[] = []
  const sleep = async (milliseconds: number) => {
    delays.push(milliseconds)
  }
  const transport = routeTransports({
    "dokploy.acme.dev": dokploy.transport,
    "ghcr.io": registry.transport,
    "developers.hostinger.com": hostinger.transport,
  })
  const provider = createDokployProvider({
    transport,
    lookup,
    sleep,
    registry: createOciRegistry({ transport, sleep, retry: TEST_POLICY.retry }),
    policy: TEST_POLICY,
  })
  const messages = { info: [] as string[], warn: [] as string[] }
  const directory = await createDirectory()
  const env: Record<string, string> = { HOSTINGER_API_TOKEN: HOSTINGER_TOKEN }
  if (options.dokployToken !== null) env.DOKPLOY_API_TOKEN = options.dokployToken ?? DOKPLOY_TOKEN
  if (options.ghcrToken !== null) env.GHCR_TOKEN = options.ghcrToken ?? GHCR_TOKEN
  const appEnv = options.env ?? { DATABASE_URL }
  const context: ProviderContext = {
    environment: "production",
    credentials: createCredentialResolver(env, createCredentialStore(directory)),
    appSecrets: createAppSecrets(appEnv),
    output: {
      info: (message) => messages.info.push(message),
      warn: (message) => messages.warn.push(message),
    },
  }
  return {
    dokploy,
    registry,
    hostinger,
    lookup,
    delays,
    messages,
    provider,
    context,
    directory,
    transport,
    sleep,
  }
}

type Setup = Awaited<ReturnType<typeof setup>>

function desiredState(overrides: Partial<DokployDesiredState> = {}): DokployDesiredState {
  return { ...productionDesiredState().dokploy, ...overrides }
}

function expectOk<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(result.message)
  }
  return result.data
}

function expectFailure<T>(result: Result<T>): string {
  if (result.ok) {
    throw new Error("expected a failure")
  }
  return result.message
}

async function planChanges(env: Setup, desired = desiredState()): Promise<Change[]> {
  return expectOk(await env.provider.plan(desired, env.context))
}

async function applyAll(env: Setup, changes: Change[]): Promise<void> {
  for (const change of changes) {
    expectOk(await env.provider.apply(change, env.context))
  }
}

async function converge(env: Setup, desired = desiredState()): Promise<void> {
  await applyAll(env, await planChanges(env, desired))
}

function everything(env: Setup): string {
  return JSON.stringify({
    requests: env.dokploy.requests.map((request) => ({ ...request, body: undefined })),
    info: env.messages.info,
    warn: env.messages.warn,
  })
}

function deployedApplication(dokploy: FakeDokploy) {
  const application = dokploy.application("shop-production")
  if (!application) throw new Error("application missing")
  return application
}

function convergedApplication(env: Setup) {
  const application = env.dokploy.seedApplication({
    sourceType: "docker",
    dockerImage: IMAGE,
    registryUrl: "ghcr.io",
    username: "acme",
    password: GHCR_TOKEN,
    env: `NODE_ENV=production\nDATABASE_URL=${DATABASE_URL}`,
  })
  application.domains.push(
    {
      domainId: "dom-shop",
      host: "shop.acme.dev",
      https: true,
      port: 3000,
      path: "/",
      certificateType: "letsencrypt",
      domainType: "application",
    },
    {
      domainId: "dom-www",
      host: "www.acme.dev",
      https: true,
      port: 3000,
      path: "/",
      certificateType: "letsencrypt",
      domainType: "application",
    },
  )
  application.deployments.push({
    deploymentId: "dep-old",
    title: "Manual deployment",
    status: "done",
    createdAt: "2026-11-01T00:00:00.000Z",
    errorMessage: null,
    polls: 0,
  })
  return application
}

describe("dokploy provider: plan", () => {
  it("plans every resource of an empty Dokploy instance in dependency order", async () => {
    const env = await setup()
    const changes = await planChanges(env)
    expect(changes.map((change) => [change.id, change.stage ?? "provision"])).toEqual([
      ["dokploy:create:project/shop", "provision"],
      ["dokploy:create:environment/shop/production", "provision"],
      ["dokploy:create:application/shop-production", "provision"],
      ["dokploy:update:image/shop-production", "provision"],
      ["dokploy:update:env/shop-production", "provision"],
      ["dokploy:create:domain/shop.acme.dev", "provision"],
      ["dokploy:update:https/shop.acme.dev", "finalize"],
      ["dokploy:create:domain/www.acme.dev", "provision"],
      ["dokploy:update:https/www.acme.dev", "finalize"],
      ["dokploy:create:deployment/shop-production", "provision"],
    ])
    expect(changes.every((change) => !change.destructive)).toBe(true)
    expect(env.dokploy.mutations()).toEqual([])
  })

  it("never puts a secret value in a plan", async () => {
    const env = await setup()
    const plan = JSON.stringify(await planChanges(env))
    expect(plan).toContain("DATABASE_URL")
    expect(plan).not.toContain(DATABASE_URL)
    expect(plan).not.toContain(GHCR_TOKEN)
    expect(plan).not.toContain(DOKPLOY_TOKEN)
  })

  it("returns no changes against a converged application", async () => {
    const env = await setup()
    convergedApplication(env)
    expect(await planChanges(env)).toEqual([])
  })

  it("discovers the default environment Dokploy creates with a project", async () => {
    const env = await setup()
    env.dokploy.projects.push({
      projectId: "prj-existing",
      name: "shop",
      environments: [{ environmentId: "env-existing", name: "production", applications: [] }],
    })
    const ids = (await planChanges(env)).map((change) => change.id)
    expect(ids).not.toContain("dokploy:create:project/shop")
    expect(ids).not.toContain("dokploy:create:environment/shop/production")
    expect(ids[0]).toBe("dokploy:create:application/shop-production")
  })

  it("plans only the env keys that differ and keeps unmanaged keys out of the plan", async () => {
    const env = await setup()
    const application = convergedApplication(env)
    application.env = `NODE_ENV=staging\nDATABASE_URL=${DATABASE_URL}\nFEATURE_FLAG=on`
    const changes = await planChanges(env)
    const envChange = changes.find((change) => change.id === "dokploy:update:env/shop-production")
    expect(envChange?.payload).toMatchObject({
      values: { NODE_ENV: "production" },
      secrets: [],
      previous: { NODE_ENV: "staging" },
    })
    expect(JSON.stringify(changes)).not.toContain("FEATURE_FLAG")
    expect(changes.map((change) => change.id)).toContain(
      "dokploy:create:deployment/shop-production",
    )
  })

  it("plans a rotated secret by name and redeploys with a new revision", async () => {
    const rotated = await setup({ env: { DATABASE_URL: ROTATED_DATABASE_URL } })
    convergedApplication(rotated)
    const changes = await planChanges(rotated)
    expect(changes.map((change) => change.id)).toEqual([
      "dokploy:update:env/shop-production",
      "dokploy:create:deployment/shop-production",
    ])
    expect(changes[0]?.payload).toMatchObject({ values: {}, secrets: ["DATABASE_URL"] })
    expect(JSON.stringify(changes)).not.toContain(ROTATED_DATABASE_URL)
  })

  it("keeps a secret that is already in Dokploy when no value is supplied", async () => {
    const env = await setup({ env: {} })
    convergedApplication(env)
    expect(await planChanges(env)).toEqual([])
  })

  it("refuses to plan when a secret has no value anywhere", async () => {
    const env = await setup({ env: {} })
    const message = expectFailure(await env.provider.plan(desiredState(), env.context))
    expect(message).toContain("The secret DATABASE_URL has no value")
  })

  it("redeploys when the last deployment failed, even if the configuration matches", async () => {
    const env = await setup()
    const application = convergedApplication(env)
    application.deployments.push({
      deploymentId: "dep-failed",
      title: "deploy-kit abc",
      status: "error",
      createdAt: "2026-11-02T00:00:00.000Z",
      errorMessage: "boom",
      polls: 0,
    })
    expect((await planChanges(env)).map((change) => change.id)).toEqual([
      "dokploy:create:deployment/shop-production",
    ])
  })

  it("rotates registry credentials without changing the image", async () => {
    const env = await setup({ ghcrToken: "ghp_new_token_9" })
    convergedApplication(env)
    const [change] = await planChanges(env)
    expect(change).toMatchObject({
      id: "dokploy:update:image/shop-production",
      summary: "Update the ghcr.io credentials of shop-production",
    })
    expect(JSON.stringify(change)).not.toContain("ghp_new_token_9")
  })

  it("leaves registry credentials alone for a public image without a GHCR token", async () => {
    const env = await setup({ ghcrToken: null })
    const application = convergedApplication(env)
    application.username = "someone"
    application.password = "kept-password"
    expect(await planChanges(env)).toEqual([])
  })

  it("plans disabling HTTPS as a destructive change", async () => {
    const env = await setup()
    convergedApplication(env)
    const changes = await planChanges(env, desiredState({ https: false }))
    expect(changes.map((change) => [change.id, change.destructive])).toEqual([
      ["dokploy:update:https/shop.acme.dev", true],
      ["dokploy:update:https/www.acme.dev", true],
    ])
  })

  it("updates the port of a managed domain and leaves unmanaged domains alone", async () => {
    const env = await setup()
    const application = convergedApplication(env)
    application.domains.push({
      domainId: "dom-legacy",
      host: "legacy.acme.dev",
      https: false,
      port: 8080,
      path: "/",
      certificateType: "none",
      domainType: "application",
    })
    const changes = await planChanges(env, desiredState({ port: 4000 }))
    expect(changes.map((change) => change.id)).toEqual([
      "dokploy:update:domain/shop.acme.dev",
      "dokploy:update:domain/www.acme.dev",
    ])
    expect(JSON.stringify(changes)).not.toContain("legacy.acme.dev")
  })

  it("refuses ambiguous projects, applications and domains", async () => {
    const env = await setup()
    env.dokploy.projects.push(
      { projectId: "prj-a", name: "shop", environments: [] },
      { projectId: "prj-b", name: "shop", environments: [] },
    )
    expect(expectFailure(await env.provider.plan(desiredState(), env.context))).toContain(
      "several projects named shop",
    )

    const duplicated = await setup()
    const application = convergedApplication(duplicated)
    application.domains.push({ ...application.domains[0]!, domainId: "dom-copy" })
    expect(
      expectFailure(await duplicated.provider.plan(desiredState(), duplicated.context)),
    ).toContain("shop.acme.dev is attached to shop-production more than once")
  })

  it("refuses to take over an application deployed from another source", async () => {
    const env = await setup()
    const application = env.dokploy.seedApplication({ sourceType: "github" })
    application.deployments.push({
      deploymentId: "dep-git",
      title: "Push to main",
      status: "done",
      createdAt: "2026-11-01T00:00:00.000Z",
      errorMessage: null,
      polls: 0,
    })
    expect(expectFailure(await env.provider.plan(desiredState(), env.context))).toContain(
      "already deployed from a github source",
    )
  })
})

describe("dokploy provider: credentials and transport", () => {
  it("explains a missing API key without calling Dokploy", async () => {
    const env = await setup({ dokployToken: null })
    const message = expectFailure(await env.provider.plan(desiredState(), env.context))
    expect(message).toContain("DOKPLOY_API_TOKEN")
    expect(env.dokploy.requests).toEqual([])
  })

  it("sends the key in x-api-key, does not retry a rejected key, and never exposes it", async () => {
    const env = await setup({ dokployToken: "dkp_wrong_key" })
    const message = expectFailure(await env.provider.plan(desiredState(), env.context))
    expect(message).toContain("deploy-kit credentials set dokploy")
    expect(env.dokploy.requests).toHaveLength(1)
    expect(env.dokploy.requests[0]?.headers["x-api-key"]).toBe("dkp_wrong_key")
    expect(message).not.toContain("dkp_wrong_key")
  })

  it("retries transient failures of reads and redacts secrets in network errors", async () => {
    const env = await setup()
    env.dokploy.script(
      "project.all",
      reply(503),
      new Error(`socket hang up while sending ${DOKPLOY_TOKEN}`),
    )
    await planChanges(env)
    expect(env.dokploy.calls("project.all")).toHaveLength(3)
    expect(env.delays).toEqual([100, 200])

    const failing = await setup()
    failing.dokploy.script(
      "project.all",
      ...Array.from({ length: 3 }, () => new Error(`reset ${DOKPLOY_TOKEN}`)),
    )
    const message = expectFailure(await failing.provider.plan(desiredState(), failing.context))
    expect(message).toContain("after 3 attempt(s)")
    expect(message).not.toContain(DOKPLOY_TOKEN)
    expect(message).toContain("[redacted]")
  })

  it("explains a Dokploy URL that does not serve the API", async () => {
    const env = await setup()
    env.dokploy.script("project.all", reply(200, "<html>login</html>"))
    expect(expectFailure(await env.provider.plan(desiredState(), env.context))).toContain(
      "Check that dokploy.url points to the Dokploy instance",
    )
  })

  it("reports permission errors with Dokploy's message", async () => {
    const env = await setup()
    env.dokploy.script(
      "project.all",
      reply(403, { code: "FORBIDDEN", message: "Insufficient access" }),
    )
    expect(expectFailure(await env.provider.plan(desiredState(), env.context))).toContain(
      "Insufficient access",
    )
  })
})

describe("dokploy provider: apply", () => {
  it("provisions, configures, deploys and enables HTTPS, then converges", async () => {
    const env = await setup()
    await converge(env)
    const application = deployedApplication(env.dokploy)
    expect(application).toMatchObject({
      sourceType: "docker",
      dockerImage: IMAGE,
      registryUrl: "ghcr.io",
      username: "acme",
      password: GHCR_TOKEN,
    })
    expect(application.env).toBe(`NODE_ENV=production\nDATABASE_URL=${DATABASE_URL}`)
    expect(
      application.domains.map((domain) => [
        domain.host,
        domain.port,
        domain.https,
        domain.certificateType,
      ]),
    ).toEqual([
      ["shop.acme.dev", 3000, true, "letsencrypt"],
      ["www.acme.dev", 3000, true, "letsencrypt"],
    ])
    expect(application.deployments.map((deployment) => deployment.status)).toEqual(["done"])
    expect(application.deployments[0]?.title).toMatch(/^deploy-kit [a-f0-9]{16}$/)
    expect(env.messages.info.some((message) => message.includes("is done"))).toBe(true)
    expect(await planChanges(env)).toEqual([])
    expect(everything(env)).not.toContain(DATABASE_URL)
    expect(everything(env)).not.toContain(GHCR_TOKEN)
  })

  it("creates domains over HTTP first and only enables HTTPS in the finalize step", async () => {
    const env = await setup()
    await converge(env)
    const creates = env.dokploy.calls("domain.create").map(bodyOf)
    expect(creates.map((body) => [body.host, body.https, body.certificateType])).toEqual([
      ["shop.acme.dev", false, "none"],
      ["www.acme.dev", false, "none"],
    ])
  })

  it("is idempotent: applying the same changes again mutates nothing", async () => {
    const env = await setup()
    const changes = await planChanges(env)
    await applyAll(env, changes)
    const before = env.dokploy.mutations().length
    await applyAll(env, changes)
    expect(env.dokploy.mutations()).toHaveLength(before)
    expect(env.dokploy.calls("application.deploy")).toHaveLength(1)
  })

  it("preserves unmanaged env lines, build settings and comments", async () => {
    const env = await setup()
    const application = convergedApplication(env)
    application.env = "# shared\nNODE_ENV=staging\nFEATURE_FLAG=on\nDATABASE_URL=" + DATABASE_URL
    application.buildArgs = "NPM_TOKEN=build-only"
    application.createEnvFile = false
    await converge(env)
    expect(application.env).toBe(
      `# shared\nNODE_ENV=production\nFEATURE_FLAG=on\nDATABASE_URL=${DATABASE_URL}`,
    )
    expect(bodyOf(env.dokploy.calls("application.saveEnvironment")[0])).toMatchObject({
      buildArgs: "NPM_TOKEN=build-only",
      createEnvFile: false,
    })
  })

  it("does not repeat a non-idempotent create after a server error, and resume finds it", async () => {
    const env = await setup()
    const [project] = await planChanges(env)
    env.dokploy.failAfterApplying("project.create", 500)
    expect(expectFailure(await env.provider.apply(project!, env.context))).toContain("HTTP 500")
    expect(env.dokploy.calls("project.create")).toHaveLength(1)
    expectOk(await env.provider.apply(project!, env.context))
    expect(env.dokploy.calls("project.create")).toHaveLength(1)
    expect(env.dokploy.projects).toHaveLength(1)
  })

  it("retries a rate-limited create", async () => {
    const env = await setup()
    const [project] = await planChanges(env)
    env.dokploy.script(
      "project.create",
      reply(429, { message: "Too many requests" }, { "retry-after": "2" }),
    )
    expectOk(await env.provider.apply(project!, env.context))
    expect(env.dokploy.calls("project.create")).toHaveLength(2)
    expect(env.delays).toContain(2_000)
  })

  it("refuses an env change when the remote value changed after the plan", async () => {
    const env = await setup()
    const application = convergedApplication(env)
    application.env = `NODE_ENV=staging\nDATABASE_URL=${DATABASE_URL}`
    const envChange = (await planChanges(env)).find((change) => change.id.includes(":env/"))!
    application.env = `NODE_ENV=qa\nDATABASE_URL=${DATABASE_URL}`
    expect(expectFailure(await env.provider.apply(envChange, env.context))).toContain(
      "changed after the plan was made",
    )
    expect(env.dokploy.calls("application.saveEnvironment")).toEqual([])
  })

  it("refuses an image change when someone switched the image after the plan", async () => {
    const env = await setup()
    const application = convergedApplication(env)
    application.dockerImage = "ghcr.io/acme/shop:v1"
    const imageChange = (await planChanges(env)).find((change) => change.id.includes(":image/"))!
    application.dockerImage = "ghcr.io/acme/shop:hotfix"
    expect(expectFailure(await env.provider.apply(imageChange, env.context))).toContain(
      "changed after the plan was made",
    )
    expect(env.dokploy.calls("application.saveDockerProvider")).toEqual([])
  })

  it("fails a step whose application disappeared", async () => {
    const env = await setup()
    convergedApplication(env)
    const [disable] = await planChanges(env, desiredState({ https: false }))
    env.dokploy.projects.splice(0)
    expect(expectFailure(await env.provider.apply(disable!, env.context))).toContain(
      "needs the application shop-production",
    )
  })

  it("rejects an invalid change payload before any request", async () => {
    const env = await setup()
    const message = expectFailure(
      await env.provider.apply(
        {
          id: "dokploy:update:env/shop-production",
          provider: "dokploy",
          action: "update",
          resource: "env/shop-production",
          summary: "Set env",
          destructive: false,
          payload: { kind: "env", target: { url: "ftp://nowhere" }, values: {}, secrets: [] },
        },
        env.context,
      ),
    )
    expect(message).toContain("is not a valid Dokploy change")
    expect(env.dokploy.requests).toEqual([])
  })

  it("fails when Dokploy accepts a change that never shows up", async () => {
    const env = await setup()
    const [project] = await planChanges(env)
    env.dokploy.ignoreMutations = true
    expect(expectFailure(await env.provider.apply(project!, env.context))).toContain(
      "did not show the expected state after 3 check(s)",
    )
  })
})

describe("dokploy provider: deployments", () => {
  async function deploymentChange(env: Setup): Promise<Change> {
    const changes = await planChanges(env)
    const deployment = changes.find((change) => change.id.includes(":deployment/"))!
    await applyAll(
      env,
      changes.filter((change) => change !== deployment && change.stage !== "finalize"),
    )
    return deployment
  }

  it("never deploys an image that is not in the registry yet, then deploys on resume", async () => {
    const env = await setup()
    env.registry.images.clear()
    const deployment = await deploymentChange(env)
    expect(expectFailure(await env.provider.apply(deployment, env.context))).toContain(
      "is not in the registry yet",
    )
    expect(env.dokploy.calls("application.deploy")).toEqual([])
    env.registry.images.add("acme/shop:latest")
    expectOk(await env.provider.apply(deployment, env.context))
    expect(env.dokploy.calls("application.deploy")).toHaveLength(1)
  })

  it("asks for a GHCR token when the registry refuses anonymous access", async () => {
    const env = await setup({ ghcrToken: null })
    const deployment = await deploymentChange(env)
    expect(expectFailure(await env.provider.apply(deployment, env.context))).toContain("GHCR_TOKEN")
    expect(env.dokploy.calls("application.deploy")).toEqual([])
  })

  it("authenticates to the registry with the GHCR token and never leaks it", async () => {
    const env = await setup()
    const deployment = await deploymentChange(env)
    expectOk(await env.provider.apply(deployment, env.context))
    const tokenRequest = env.registry.requests.find((request) => request.url.includes("/token"))
    expect(tokenRequest?.headers.Authorization).toMatch(/^Basic /)
    expect(new URL(tokenRequest!.url).searchParams.get("scope")).toBe("repository:acme/shop:pull")
  })

  it("reports a failed deployment and triggers a fresh one on resume", async () => {
    const env = await setup()
    const deployment = await deploymentChange(env)
    env.dokploy.outcome = {
      status: "error",
      pollsUntilFinished: 1,
      pollsUntilVisible: 0,
      errorMessage: `exit code 1 with ${DATABASE_URL}`,
    }
    const message = expectFailure(await env.provider.apply(deployment, env.context))
    expect(message).toContain("ended with status error")
    expect(message).not.toContain(DATABASE_URL)
    env.dokploy.outcome = { status: "done", pollsUntilFinished: 1, pollsUntilVisible: 0 }
    expectOk(await env.provider.apply(deployment, env.context))
    expect(env.dokploy.calls("application.deploy")).toHaveLength(2)
  })

  it("keeps tracking a slow deployment on resume instead of starting another", async () => {
    const env = await setup()
    const deployment = await deploymentChange(env)
    env.dokploy.outcome = { status: "running", pollsUntilFinished: 1, pollsUntilVisible: 0 }
    expect(expectFailure(await env.provider.apply(deployment, env.context))).toContain(
      "was still running after 6 check(s)",
    )
    env.dokploy.outcome = { status: "done", pollsUntilFinished: 8, pollsUntilVisible: 0 }
    expectOk(await env.provider.apply(deployment, env.context))
    expect(env.dokploy.calls("application.deploy")).toHaveLength(1)
    expect(env.messages.info.some((message) => message.includes("tracking deployment"))).toBe(true)
  })

  it("waits for a queued deployment to appear", async () => {
    const env = await setup()
    const deployment = await deploymentChange(env)
    env.dokploy.outcome = { status: "done", pollsUntilFinished: 1, pollsUntilVisible: 2 }
    expectOk(await env.provider.apply(deployment, env.context))
  })

  it("fails when an accepted deployment never appears", async () => {
    const env = await setup()
    const deployment = await deploymentChange(env)
    env.dokploy.outcome = { status: "done", pollsUntilFinished: 1, pollsUntilVisible: 99 }
    expect(expectFailure(await env.provider.apply(deployment, env.context))).toContain(
      "did not appear after 6 check(s)",
    )
  })

  it("refuses to deploy an application that does not run the planned image", async () => {
    const env = await setup()
    const deployment = await deploymentChange(env)
    deployedApplication(env.dokploy).dockerImage = "ghcr.io/acme/shop:other"
    expect(expectFailure(await env.provider.apply(deployment, env.context))).toContain(
      "does not run ghcr.io/acme/shop:latest yet",
    )
    expect(env.dokploy.calls("application.deploy")).toEqual([])
  })

  it("does not deploy the same revision twice", async () => {
    const env = await setup()
    const deployment = await deploymentChange(env)
    expectOk(await env.provider.apply(deployment, env.context))
    expectOk(await env.provider.apply(deployment, env.context))
    expect(env.dokploy.calls("application.deploy")).toHaveLength(1)
    expect(
      env.messages.info.some((message) => message.includes("already runs this revision")),
    ).toBe(true)
  })
})

describe("dokploy provider: HTTPS", () => {
  it("does not enable HTTPS before DNS serves the domain, then enables it on resume", async () => {
    const env = await setup({ dnsReady: false })
    const changes = await planChanges(env)
    const finalize = changes.filter((change) => change.stage === "finalize")
    await applyAll(
      env,
      changes.filter((change) => change.stage !== "finalize"),
    )
    const message = expectFailure(await env.provider.apply(finalize[0]!, env.context))
    expect(message).toContain("HTTPS was not enabled on shop.acme.dev because its DNS is not ready")
    expect(env.dokploy.calls("domain.update")).toEqual([])
    env.hostinger.zones.set("acme.dev", [
      recordSet("shop", "A", ["203.0.113.10"]),
      recordSet("www", "CNAME", ["shop.acme.dev."]),
    ])
    await applyAll(env, finalize)
    expect(deployedApplication(env.dokploy).domains.every((domain) => domain.https)).toBe(true)
  })

  it("does not enable HTTPS while DNS still points elsewhere", async () => {
    const env = await setup()
    env.hostinger.zones.set("acme.dev", [
      recordSet("shop", "A", ["198.51.100.99"]),
      recordSet("www", "CNAME", ["shop.acme.dev."]),
    ])
    const changes = await planChanges(env)
    await applyAll(
      env,
      changes.filter((change) => change.stage !== "finalize"),
    )
    const finalize = changes.find((change) => change.stage === "finalize")!
    expect(expectFailure(await env.provider.apply(finalize, env.context))).toContain(
      "198.51.100.99",
    )
  })
})

describe("dokploy provider through the engine", () => {
  async function engine(env: Setup) {
    const { providers } = createInMemoryProviders()
    providers.ghcr = {
      id: "ghcr",
      plan: async () => ({ ok: true, data: [] }),
      apply: providers.ghcr.apply,
    }
    providers.github = {
      id: "github",
      plan: async () => ({ ok: true, data: [] }),
      apply: providers.github.apply,
    }
    providers.dokploy = env.provider
    providers.dns = createHostingerDnsProvider({
      transport: env.transport,
      lookup: env.lookup,
      sleep: env.sleep,
      policy: {
        retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 1 },
        verify: { attempts: 2, intervalMs: 1 },
        authoritative: { attempts: 2, intervalMs: 1 },
        publicResolvers: { attempts: 1, intervalMs: 1 },
      },
    })
    const store = createRunStore(env.directory)
    const desired = productionDesiredState()
    return { providers, store, desired }
  }

  it("orders DNS before HTTPS, applies everything and converges", async () => {
    const env = await setup({ dnsReady: false })
    const { providers, store, desired } = await engine(env)
    const plan = expectOk(await createPlan(providers, desired, env.context))
    expect(plan.changes.map((change) => change.provider)).toEqual([
      ...Array.from({ length: 8 }, () => "dokploy"),
      "dns",
      "dns",
      "dokploy",
      "dokploy",
    ])
    const report = expectOk(
      await executePlan({
        plan,
        providers,
        context: env.context,
        store,
        approve: async () => false,
      }),
    )
    expect(report.outcome).toBe("applied")
    const again = expectOk(await createPlan(providers, desired, env.context))
    expect(again.changes).toEqual([])
  })

  it("records a failed deployment step and resumes the same run once the image exists", async () => {
    const env = await setup()
    env.registry.images.clear()
    const { providers, store, desired } = await engine(env)
    const plan = expectOk(await createPlan(providers, desired, env.context))
    const failed = await executePlan({
      plan,
      providers,
      context: env.context,
      store,
      approve: async () => true,
    })
    expect(expectFailure(failed)).toContain('run "deploy-kit resume"')
    const state = expectOk(await store.load("production"))!
    expect(state.status).toBe("failed")
    expect(state.steps["dokploy:create:deployment/shop-production"]?.status).toBe("failed")
    expect(state.steps["dokploy:create:application/shop-production"]?.status).toBe("completed")

    env.registry.images.add("acme/shop:latest")
    const mutationsBefore = env.dokploy.mutations().length
    const resumed = expectOk(
      await executePlan({
        plan,
        providers,
        context: env.context,
        store,
        approve: async () => true,
        previous: state,
      }),
    )
    expect(resumed.outcome).toBe("applied")
    if (resumed.outcome !== "applied") return
    expect(resumed.skipped).toContain("dokploy:create:project/shop")
    expect(resumed.applied[0]).toBe("dokploy:create:deployment/shop-production")
    expect(env.dokploy.calls("project.create")).toHaveLength(1)
    expect(env.dokploy.mutations().slice(mutationsBefore).map(procedureOf)).toEqual([
      "application.deploy",
      "domain.update",
      "domain.update",
    ])
    expect(JSON.stringify(state)).not.toContain(DATABASE_URL)
  })
})

describe("dokploy client wiring", () => {
  it("talks only to the configured Dokploy URL", async () => {
    const env = await setup()
    await planChanges(env)
    expect(
      env.dokploy.requests.every((request) => request.url.startsWith(`${DOKPLOY_URL}/api/`)),
    ).toBe(true)
  })
})
