import type { HttpRequest, HttpResponse, HttpTransport } from "@/modules/providers"

export const DOKPLOY_URL = "https://dokploy.acme.dev"
export const DOKPLOY_TOKEN = "dkp_test_key_8a7f3c"
export const GHCR_TOKEN = "ghp_test_registry_41b9"
export const REGISTRY_HOST = "ghcr.io"

const API_PREFIX = `${DOKPLOY_URL}/api/`
const FORBIDDEN_PROCEDURE = /\.(delete|remove|reset|clear|kill|stop)/i

export type FakeDomain = {
  domainId: string
  host: string
  https: boolean
  port: number | null
  path: string | null
  certificateType: string
  domainType: string | null
}

export type FakeDeployment = {
  deploymentId: string
  title: string
  status: string
  createdAt: string
  errorMessage: string | null
  polls: number
}

export type FakeApplication = {
  applicationId: string
  name: string
  appName: string
  sourceType: string
  dockerImage: string | null
  username: string | null
  password: string | null
  registryUrl: string | null
  env: string | null
  buildArgs: string | null
  buildSecrets: string | null
  createEnvFile: boolean
  serverId: string | null
  domains: FakeDomain[]
  deployments: FakeDeployment[]
}

export type FakeEnvironment = {
  environmentId: string
  name: string
  applications: FakeApplication[]
}

export type FakeProject = {
  projectId: string
  name: string
  environments: FakeEnvironment[]
}

export type DeploymentOutcome = {
  status: "done" | "error" | "running"
  pollsUntilFinished: number
  pollsUntilVisible: number
  errorMessage?: string
}

type Body = Record<string, unknown>

export type FakeDokploy = {
  transport: HttpTransport
  projects: FakeProject[]
  requests: HttpRequest[]
  outcome: DeploymentOutcome
  ignoreMutations: boolean
  script(procedure: string, ...replies: (HttpResponse | Error)[]): void
  failAfterApplying(procedure: string, status: number): void
  calls(procedure: string): HttpRequest[]
  mutations(): HttpRequest[]
  application(name: string): FakeApplication | undefined
  seedApplication(options?: Partial<FakeApplication>): FakeApplication
}

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return { status, body, headers }
}

export function createFakeDokploy(): FakeDokploy {
  const projects: FakeProject[] = []
  const requests: HttpRequest[] = []
  const scripted: { procedure: string; reply: HttpResponse | Error }[] = []
  const failures = new Map<string, number>()
  const pendingDeployments: { application: FakeApplication; deployment: FakeDeployment }[] = []
  let sequence = 0
  let clock = Date.parse("2026-12-01T00:00:00.000Z")
  const nextId = (prefix: string) => `${prefix}-${(sequence += 1)}`
  const timestamp = () => new Date((clock += 1_000)).toISOString()

  const applications = () =>
    projects.flatMap((project) =>
      project.environments.flatMap((environment) => environment.applications),
    )
  const findApplication = (applicationId: unknown) =>
    applications().find((application) => application.applicationId === applicationId)

  function newApplication(name: string, overrides: Partial<FakeApplication> = {}): FakeApplication {
    return {
      applicationId: nextId("app"),
      name,
      appName: name,
      sourceType: "github",
      dockerImage: null,
      username: null,
      password: null,
      registryUrl: null,
      env: null,
      buildArgs: null,
      buildSecrets: null,
      createEnvFile: true,
      serverId: null,
      domains: [],
      deployments: [],
      ...overrides,
    }
  }

  function handle(procedure: string, query: URLSearchParams, body: Body): HttpResponse {
    const mutate = (effect: () => void) => {
      if (!fake.ignoreMutations) {
        effect()
      }
    }
    switch (procedure) {
      case "project.all":
        return reply(
          200,
          projects.map((project) => ({
            projectId: project.projectId,
            name: project.name,
            environments: project.environments.map((environment) => ({
              environmentId: environment.environmentId,
              name: environment.name,
              isDefault: environment.name === "production",
              applications: environment.applications.map((application) => ({
                applicationId: application.applicationId,
                name: application.name,
                applicationStatus: "idle",
              })),
            })),
          })),
        )
      case "project.create": {
        const project: FakeProject = {
          projectId: nextId("prj"),
          name: String(body.name),
          environments: [{ environmentId: nextId("env"), name: "production", applications: [] }],
        }
        mutate(() => projects.push(project))
        return reply(200, { project, environment: project.environments[0] })
      }
      case "environment.create": {
        const project = projects.find((candidate) => candidate.projectId === body.projectId)
        if (!project) return reply(404, { code: "NOT_FOUND", message: "Project not found" })
        mutate(() =>
          project.environments.push({
            environmentId: nextId("env"),
            name: String(body.name),
            applications: [],
          }),
        )
        return reply(200, {})
      }
      case "application.one": {
        const application = findApplication(query.get("applicationId"))
        return application
          ? reply(200, { ...structuredClone(application), environment: {}, mounts: [] })
          : reply(404, { code: "NOT_FOUND", message: "Application not found" })
      }
      case "application.create": {
        const environment = projects
          .flatMap((project) => project.environments)
          .find((candidate) => candidate.environmentId === body.environmentId)
        if (!environment) return reply(404, { code: "NOT_FOUND", message: "Environment not found" })
        const application = newApplication(String(body.name), {
          serverId: typeof body.serverId === "string" ? body.serverId : null,
        })
        mutate(() => environment.applications.push(application))
        return reply(200, application)
      }
      case "application.saveDockerProvider": {
        const application = findApplication(body.applicationId)
        if (!application) return reply(404, { code: "NOT_FOUND", message: "Application not found" })
        mutate(() =>
          Object.assign(application, {
            sourceType: "docker",
            dockerImage: body.dockerImage,
            username: body.username,
            password: body.password,
            registryUrl: body.registryUrl,
          }),
        )
        return reply(200, true)
      }
      case "application.saveEnvironment": {
        const application = findApplication(body.applicationId)
        if (!application) return reply(404, { code: "NOT_FOUND", message: "Application not found" })
        for (const key of ["env", "buildArgs", "buildSecrets", "createEnvFile"]) {
          if (!(key in body)) {
            return reply(400, { code: "BAD_REQUEST", message: `${key} is required` })
          }
        }
        mutate(() =>
          Object.assign(application, {
            env: body.env,
            buildArgs: body.buildArgs,
            buildSecrets: body.buildSecrets,
            createEnvFile: body.createEnvFile,
          }),
        )
        return reply(200, true)
      }
      case "application.deploy": {
        const application = findApplication(body.applicationId)
        if (!application) return reply(404, { code: "NOT_FOUND", message: "Application not found" })
        mutate(() =>
          pendingDeployments.push({
            application,
            deployment: {
              deploymentId: nextId("dep"),
              title: String(body.title ?? "Manual deployment"),
              status: "running",
              createdAt: timestamp(),
              errorMessage: null,
              polls: 0,
            },
          }),
        )
        return reply(200, undefined)
      }
      case "deployment.all": {
        const application = findApplication(query.get("applicationId"))
        if (!application) return reply(404, { code: "NOT_FOUND", message: "Application not found" })
        advanceDeployments(application)
        return reply(
          200,
          [...application.deployments]
            .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
            .map(({ polls: _polls, ...deployment }) => ({
              ...deployment,
              applicationId: application.applicationId,
            })),
        )
      }
      case "domain.create": {
        const application = findApplication(body.applicationId)
        if (!application) return reply(404, { code: "NOT_FOUND", message: "Application not found" })
        if (body.https === true && !body.certificateType) {
          return reply(400, { code: "BAD_REQUEST", message: "certificateType is required" })
        }
        mutate(() =>
          application.domains.push({
            domainId: nextId("dom"),
            host: String(body.host),
            https: body.https === true,
            port: typeof body.port === "number" ? body.port : 3000,
            path: typeof body.path === "string" ? body.path : "/",
            certificateType: String(body.certificateType ?? "none"),
            domainType: String(body.domainType ?? "application"),
          }),
        )
        return reply(200, {})
      }
      case "domain.update": {
        const domain = applications()
          .flatMap((application) => application.domains)
          .find((candidate) => candidate.domainId === body.domainId)
        if (!domain) return reply(404, { code: "NOT_FOUND", message: "Domain not found" })
        if (typeof body.host !== "string") {
          return reply(400, { code: "BAD_REQUEST", message: "host is required" })
        }
        mutate(() =>
          Object.assign(domain, {
            host: body.host,
            path: body.path,
            port: body.port,
            https: body.https,
            certificateType: body.certificateType,
          }),
        )
        return reply(200, {})
      }
      default:
        throw new Error(`unexpected Dokploy procedure ${procedure}`)
    }
  }

  function advanceDeployments(application: FakeApplication) {
    for (const pending of pendingDeployments.filter((entry) => entry.application === application)) {
      pending.deployment.polls += 1
      if (pending.deployment.polls > fake.outcome.pollsUntilVisible) {
        application.deployments.push(pending.deployment)
        pendingDeployments.splice(pendingDeployments.indexOf(pending), 1)
        pending.deployment.polls = 0
      }
    }
    for (const deployment of application.deployments.filter(
      (entry) => entry.status === "running",
    )) {
      deployment.polls += 1
      if (
        fake.outcome.status !== "running" &&
        deployment.polls >= fake.outcome.pollsUntilFinished
      ) {
        deployment.status = fake.outcome.status
        deployment.errorMessage = fake.outcome.errorMessage ?? null
      }
    }
  }

  const fake: FakeDokploy = {
    projects,
    requests,
    ignoreMutations: false,
    outcome: { status: "done", pollsUntilFinished: 2, pollsUntilVisible: 0 },
    script: (procedure, ...replies) =>
      scripted.push(...replies.map((entry) => ({ procedure, reply: entry }))),
    failAfterApplying: (procedure, status) => failures.set(procedure, status),
    calls: (procedure) => requests.filter((request) => procedureOf(request) === procedure),
    mutations: () => requests.filter((request) => request.method === "POST"),
    application: (name) => applications().find((application) => application.name === name),
    seedApplication: (options = {}) => {
      const project: FakeProject = projects.find((candidate) => candidate.name === "shop") ?? {
        projectId: nextId("prj"),
        name: "shop",
        environments: [{ environmentId: nextId("env"), name: "production", applications: [] }],
      }
      if (!projects.includes(project)) projects.push(project)
      const application = newApplication("shop-production", options)
      project.environments[0]?.applications.push(application)
      return application
    },
    transport: async (request) => {
      requests.push(request)
      if (!request.url.startsWith(API_PREFIX)) {
        throw new Error(`unexpected host in ${request.url}`)
      }
      const url = new URL(request.url)
      const procedure = url.pathname.slice("/api/".length)
      if (FORBIDDEN_PROCEDURE.test(procedure)) {
        throw new Error(`deploy-kit must never call ${procedure}`)
      }
      const index = scripted.findIndex((entry) => entry.procedure === procedure)
      if (index >= 0) {
        const [entry] = scripted.splice(index, 1)
        if (entry?.reply instanceof Error) throw entry.reply
        if (entry) return entry.reply
      }
      if (request.headers["x-api-key"] !== DOKPLOY_TOKEN) {
        return reply(401, { code: "UNAUTHORIZED", message: "Unauthorized", issues: [] })
      }
      const expectedMethod = isQuery(procedure) ? "GET" : "POST"
      if (request.method !== expectedMethod) {
        return reply(405, { code: "METHOD_NOT_SUPPORTED", message: "Method not supported" })
      }
      const body = request.body === undefined ? {} : (JSON.parse(request.body) as Body)
      const response = handle(procedure, url.searchParams, body)
      const failure = failures.get(procedure)
      if (failure !== undefined) {
        failures.delete(procedure)
        return reply(failure, { code: "INTERNAL_SERVER_ERROR", message: "Internal server error" })
      }
      return response
    },
  }
  return fake
}

function isQuery(procedure: string): boolean {
  return ["project.all", "application.one", "deployment.all"].includes(procedure)
}

export function procedureOf(request: HttpRequest): string {
  return new URL(request.url).pathname.slice("/api/".length)
}

export function bodyOf(request: HttpRequest | undefined): Body {
  return request?.body === undefined ? {} : (JSON.parse(request.body) as Body)
}

export type FakeRegistry = {
  transport: HttpTransport
  images: Set<string>
  isPrivate: boolean
  requests: HttpRequest[]
}

const MANIFEST_PATH = /^\/v2\/(.+)\/manifests\/([^/]+)$/

export function createFakeRegistry(): FakeRegistry {
  const expectedBasic = `Basic ${Buffer.from(`acme:${GHCR_TOKEN}`).toString("base64")}`
  const registry: FakeRegistry = {
    images: new Set(),
    isPrivate: true,
    requests: [],
    transport: async (request) => {
      registry.requests.push(request)
      const url = new URL(request.url)
      if (url.host !== REGISTRY_HOST) {
        throw new Error(`unexpected host in ${request.url}`)
      }
      if (url.pathname === "/token") {
        const authorization = request.headers.Authorization
        if (authorization !== undefined && authorization !== expectedBasic) {
          return reply(401, { errors: [{ code: "UNAUTHORIZED" }] })
        }
        return reply(200, { token: authorization ? "bearer-authenticated" : "bearer-anonymous" })
      }
      const match = MANIFEST_PATH.exec(url.pathname)
      if (!match || request.method !== "HEAD") {
        return reply(404)
      }
      const [, repository, tag] = match
      const authorization = request.headers.Authorization
      if (authorization === undefined) {
        return reply(401, undefined, {
          "www-authenticate": `Bearer realm="https://${REGISTRY_HOST}/token",service="${REGISTRY_HOST}",scope="repository:${repository}:pull"`,
        })
      }
      if (registry.isPrivate && authorization !== "Bearer bearer-authenticated") {
        return reply(403)
      }
      return registry.images.has(`${repository}:${decodeURIComponent(tag ?? "")}`)
        ? reply(200)
        : reply(404)
    },
  }
  return registry
}

export function routeTransports(routes: Record<string, HttpTransport>): HttpTransport {
  return async (request) => {
    const route = routes[new URL(request.url).host]
    if (route === undefined) {
      throw new Error(`unexpected host in ${request.url}`)
    }
    return route(request)
  }
}
