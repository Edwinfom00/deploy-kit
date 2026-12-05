import type { z } from "zod"
import { errorMessage, fail, succeed, type Failure, type Result } from "@/lib/result"
import { Secret } from "@/modules/credentials"
import type {
  DokployApplication,
  DokployDeployment,
  DokployProject,
  HttpMethod,
  HttpResponse,
  HttpTransport,
  RetryPolicy,
  Sleep,
} from "@/modules/providers/@types"
import {
  DOKPLOY_API_KEY_HEADER,
  DOKPLOY_APPLICATION_DOMAIN_TYPE,
  DOKPLOY_API_PREFIX,
  DOKPLOY_ERROR_MESSAGES,
  DOKPLOY_OPERATION_COPY,
  DOKPLOY_PROCEDURES,
  DOKPLOY_USER_AGENT,
} from "@/modules/providers/constants/dokploy"
import { HTTP_STATUS } from "@/modules/providers/constants/http"
import {
  exchangeWithRetry,
  isSuccessStatus,
  isTransientStatus,
  redactSecrets,
  type Exchange,
} from "@/modules/providers/server/http-retry"
import {
  dokployApplicationSchema,
  dokployDeploymentsSchema,
  dokployErrorSchema,
  dokployProjectsSchema,
} from "@/modules/providers/validators/dokploy-schemas"

export type DokployClientOptions = {
  transport: HttpTransport
  baseUrl: string
  token: Secret
  redact: readonly Secret[]
  sleep: Sleep
  retry: RetryPolicy
  signal?: AbortSignal
}

export type CreateApplicationInput = {
  name: string
  environmentId: string
  serverId: string | null
  description: string
}

export type SaveDockerProviderInput = {
  applicationId: string
  dockerImage: string
  registryUrl: string | null
  username: string | null
  password: Secret | null
}

export type SaveEnvironmentInput = {
  applicationId: string
  env: Secret
  buildArgs: string | null
  buildSecrets: string | null
  createEnvFile: boolean
}

export type DomainInput = {
  host: string
  path: string
  port: number | null
  https: boolean
  certificateType: string
}

export type DokployClient = {
  listProjects(): Promise<Result<DokployProject[]>>
  getApplication(applicationId: string, name: string): Promise<Result<DokployApplication>>
  listDeployments(applicationId: string, name: string): Promise<Result<DokployDeployment[]>>
  createProject(name: string, description: string): Promise<Result>
  createEnvironment(projectId: string, name: string, description: string): Promise<Result>
  createApplication(input: CreateApplicationInput): Promise<Result>
  saveDockerProvider(input: SaveDockerProviderInput, name: string): Promise<Result>
  saveEnvironment(input: SaveEnvironmentInput, name: string): Promise<Result>
  deployApplication(applicationId: string, name: string, title: string): Promise<Result>
  createDomain(applicationId: string, domain: DomainInput): Promise<Result>
  updateDomain(domainId: string, domain: DomainInput): Promise<Result>
}

type DokployRequest = {
  operation: string
  method: HttpMethod
  procedure: string
  query?: Record<string, string>
  body?: Record<string, unknown>
  idempotent: boolean
}

export function createDokployClient(options: DokployClientOptions): DokployClient {
  const secrets = [options.token, ...options.redact]
  const redact = (text: string) => redactSecrets(text, secrets)

  function urlFor(request: DokployRequest): string {
    const url = new URL(`${DOKPLOY_API_PREFIX}${request.procedure}`, options.baseUrl)
    for (const [key, value] of Object.entries(request.query ?? {})) {
      url.searchParams.set(key, value)
    }
    return url.toString()
  }

  async function exchange(request: DokployRequest): Promise<Exchange> {
    try {
      const response = await options.transport({
        method: request.method,
        url: urlFor(request),
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": DOKPLOY_USER_AGENT,
          [DOKPLOY_API_KEY_HEADER]: options.token.reveal(),
        },
        body: request.body === undefined ? undefined : JSON.stringify(revealBody(request.body)),
        signal: options.signal,
      })
      return { kind: "response", response }
    } catch (error) {
      return { kind: "error", reason: redact(errorMessage(error)) }
    }
  }

  function describeFailure(
    request: DokployRequest,
    response: HttpResponse,
    attempts: number,
  ): Failure {
    const parsed = dokployErrorSchema.safeParse(response.body)
    const message = redact(
      (parsed.success ? parsed.data.message : undefined) ?? DOKPLOY_ERROR_MESSAGES.noMessage,
    )
    switch (response.status) {
      case HTTP_STATUS.unauthorized:
        return fail(DOKPLOY_ERROR_MESSAGES.unauthorized)
      case HTTP_STATUS.forbidden:
        return fail(DOKPLOY_ERROR_MESSAGES.forbidden(request.operation, message))
      case HTTP_STATUS.notFound:
        return fail(DOKPLOY_ERROR_MESSAGES.notFound(request.operation, message))
    }
    return isTransientStatus(response.status)
      ? fail(DOKPLOY_ERROR_MESSAGES.unavailable(request.operation, response.status, attempts))
      : fail(DOKPLOY_ERROR_MESSAGES.rejected(request.operation, response.status, message))
  }

  async function send(request: DokployRequest): Promise<Result<unknown>> {
    const outcome = await exchangeWithRetry(() => exchange(request), {
      retry: options.retry,
      sleep: options.sleep,
      idempotent: request.idempotent,
    })
    if (outcome.kind === "error") {
      return fail(
        DOKPLOY_ERROR_MESSAGES.network(request.operation, outcome.reason, outcome.attempts),
      )
    }
    return isSuccessStatus(outcome.response.status)
      ? succeed(outcome.response.body)
      : describeFailure(request, outcome.response, outcome.attempts)
  }

  async function query<TSchema extends z.ZodType>(
    request: Omit<DokployRequest, "method" | "idempotent">,
    schema: TSchema,
  ): Promise<Result<z.infer<TSchema>>> {
    const response = await send({ ...request, method: "GET", idempotent: true })
    if (!response.ok) {
      return response
    }
    const parsed = schema.safeParse(response.data)
    return parsed.success
      ? succeed(parsed.data)
      : fail(DOKPLOY_ERROR_MESSAGES.unexpectedResponse(request.operation))
  }

  async function mutate(request: Omit<DokployRequest, "method">): Promise<Result> {
    const response = await send({ ...request, method: "POST" })
    return response.ok ? succeed() : response
  }

  return {
    listProjects: () =>
      query(
        {
          operation: DOKPLOY_OPERATION_COPY.listProjects,
          procedure: DOKPLOY_PROCEDURES.listProjects,
        },
        dokployProjectsSchema,
      ),
    getApplication: (applicationId, name) =>
      query(
        {
          operation: DOKPLOY_OPERATION_COPY.getApplication(name),
          procedure: DOKPLOY_PROCEDURES.getApplication,
          query: { applicationId },
        },
        dokployApplicationSchema,
      ),
    listDeployments: (applicationId, name) =>
      query(
        {
          operation: DOKPLOY_OPERATION_COPY.listDeployments(name),
          procedure: DOKPLOY_PROCEDURES.listDeployments,
          query: { applicationId },
        },
        dokployDeploymentsSchema,
      ),
    createProject: (name, description) =>
      mutate({
        operation: DOKPLOY_OPERATION_COPY.createProject(name),
        procedure: DOKPLOY_PROCEDURES.createProject,
        body: { name, description },
        idempotent: false,
      }),
    createEnvironment: (projectId, name, description) =>
      mutate({
        operation: DOKPLOY_OPERATION_COPY.createEnvironment(name),
        procedure: DOKPLOY_PROCEDURES.createEnvironment,
        body: { projectId, name, description },
        idempotent: false,
      }),
    createApplication: (input) =>
      mutate({
        operation: DOKPLOY_OPERATION_COPY.createApplication(input.name),
        procedure: DOKPLOY_PROCEDURES.createApplication,
        body: {
          name: input.name,
          appName: input.name,
          description: input.description,
          environmentId: input.environmentId,
          ...(input.serverId === null ? {} : { serverId: input.serverId }),
        },
        idempotent: false,
      }),
    saveDockerProvider: (input, name) =>
      mutate({
        operation: DOKPLOY_OPERATION_COPY.saveDockerProvider(name),
        procedure: DOKPLOY_PROCEDURES.saveDockerProvider,
        body: { ...input },
        idempotent: true,
      }),
    saveEnvironment: (input, name) =>
      mutate({
        operation: DOKPLOY_OPERATION_COPY.saveEnvironment(name),
        procedure: DOKPLOY_PROCEDURES.saveEnvironment,
        body: { ...input },
        idempotent: true,
      }),
    deployApplication: (applicationId, name, title) =>
      mutate({
        operation: DOKPLOY_OPERATION_COPY.deployApplication(name),
        procedure: DOKPLOY_PROCEDURES.deployApplication,
        body: { applicationId, title },
        idempotent: false,
      }),
    createDomain: (applicationId, domain) =>
      mutate({
        operation: DOKPLOY_OPERATION_COPY.createDomain(domain.host),
        procedure: DOKPLOY_PROCEDURES.createDomain,
        body: { ...domain, applicationId, domainType: DOKPLOY_APPLICATION_DOMAIN_TYPE },
        idempotent: false,
      }),
    updateDomain: (domainId, domain) =>
      mutate({
        operation: DOKPLOY_OPERATION_COPY.updateDomain(domain.host),
        procedure: DOKPLOY_PROCEDURES.updateDomain,
        body: { ...domain, domainId },
        idempotent: true,
      }),
  }
}

function revealBody(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(body).map(([key, value]) => [
      key,
      value instanceof Secret ? value.reveal() : value,
    ]),
  )
}
