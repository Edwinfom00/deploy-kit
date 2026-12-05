import { errorMessage, fail, succeed, type Failure, type Result } from "@/lib/result"
import type { Secret } from "@/modules/credentials"
import type {
  HostingerDnsPolicy,
  HostingerRecordSet,
  HostingerZoneUpdate,
  HttpMethod,
  HttpResponse,
  HttpTransport,
  Sleep,
} from "@/modules/providers/@types"
import {
  HOSTINGER_DNS_ZONES_PATH,
  HOSTINGER_ERROR_MESSAGES,
  HOSTINGER_OPERATION_COPY,
  HOSTINGER_TRANSIENT_STATUSES,
  HOSTINGER_USER_AGENT,
  HOSTINGER_VALIDATE_SUFFIX,
  HTTP_STATUS,
} from "@/modules/providers/constants/hostinger"
import {
  hostingerErrorSchema,
  hostingerZoneSchema,
} from "@/modules/providers/validators/hostinger-schemas"

const MILLISECONDS_PER_SECOND = 1_000

export type HostingerClientOptions = {
  transport: HttpTransport
  token: Secret
  sleep: Sleep
  retry: HostingerDnsPolicy["retry"]
  baseUrl: string
  signal?: AbortSignal
  now?: () => number
}

export type HostingerRecordFilter = { name: string; type: string }

export type HostingerClient = {
  getZone(zone: string): Promise<Result<HostingerRecordSet[]>>
  validateZone(zone: string, update: HostingerZoneUpdate): Promise<Result>
  updateZone(zone: string, update: HostingerZoneUpdate): Promise<Result>
  deleteRecordSets(zone: string, filters: HostingerRecordFilter[]): Promise<Result>
}

type HostingerRequest = {
  operation: string
  zone: string
  method: HttpMethod
  path: string
  body?: unknown
  idempotent: boolean
}

type Exchange = { kind: "response"; response: HttpResponse } | { kind: "error"; reason: string }

export function createHostingerClient(options: HostingerClientOptions): HostingerClient {
  const now = options.now ?? Date.now

  function redact(text: string): string {
    const token = options.token.reveal()
    return token === "" ? text : text.split(token).join(String(options.token))
  }

  async function exchange(request: HostingerRequest): Promise<Exchange> {
    try {
      const response = await options.transport({
        method: request.method,
        url: `${options.baseUrl}${request.path}`,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": HOSTINGER_USER_AGENT,
          Authorization: `Bearer ${options.token.reveal()}`,
        },
        body: request.body === undefined ? undefined : JSON.stringify(request.body),
        signal: options.signal,
      })
      return { kind: "response", response }
    } catch (error) {
      return { kind: "error", reason: redact(errorMessage(error)) }
    }
  }

  function describeFailure(
    request: HostingerRequest,
    response: HttpResponse,
    attempts: number,
  ): Failure {
    const parsed = hostingerErrorSchema.safeParse(response.body)
    const details = parsed.success ? parsed.data : {}
    const message = redact(details.message ?? HOSTINGER_ERROR_MESSAGES.noMessage)
    const withCorrelation = (text: string) =>
      details.correlation_id
        ? HOSTINGER_ERROR_MESSAGES.withCorrelation(text, details.correlation_id)
        : text

    if (response.status === HTTP_STATUS.unauthorized) {
      return fail(withCorrelation(HOSTINGER_ERROR_MESSAGES.unauthorized))
    }
    if (response.status === HTTP_STATUS.notFound && request.method === "GET") {
      return fail(withCorrelation(HOSTINGER_ERROR_MESSAGES.zoneNotFound(request.zone)))
    }
    if (isTransient(response.status)) {
      return fail(
        withCorrelation(
          HOSTINGER_ERROR_MESSAGES.unavailable(request.operation, response.status, attempts),
        ),
      )
    }
    const rejected = withCorrelation(
      HOSTINGER_ERROR_MESSAGES.rejected(request.operation, response.status, message),
    )
    return response.status === HTTP_STATUS.unprocessable && details.errors
      ? fail(rejected, redactFieldErrors(details.errors))
      : fail(rejected)
  }

  function redactFieldErrors(errors: Record<string, string[]>): Record<string, string[]> {
    return Object.fromEntries(
      Object.entries(errors).map(([field, messages]) => [field, messages.map(redact)]),
    )
  }

  function retryDelay(attempt: number, retryAfter: string | undefined): number {
    const { baseDelayMs, maxDelayMs } = options.retry
    const exponential = baseDelayMs * 2 ** (attempt - 1)
    return Math.min(Math.max(exponential, parseRetryAfter(retryAfter, now()) ?? 0), maxDelayMs)
  }

  async function send(request: HostingerRequest): Promise<Result<unknown>> {
    for (let attempt = 1; ; attempt += 1) {
      const outcome = await exchange(request)
      if (outcome.kind === "response" && isSuccess(outcome.response.status)) {
        return succeed(outcome.response.body)
      }
      const canRetry =
        attempt < options.retry.maxAttempts &&
        (outcome.kind === "error"
          ? request.idempotent
          : isRetryable(outcome.response.status, request.idempotent))
      if (!canRetry) {
        return outcome.kind === "error"
          ? fail(HOSTINGER_ERROR_MESSAGES.network(request.operation, outcome.reason, attempt))
          : describeFailure(request, outcome.response, attempt)
      }
      const retryAfter =
        outcome.kind === "response" ? outcome.response.headers["retry-after"] : undefined
      await options.sleep(retryDelay(attempt, retryAfter))
    }
  }

  const zonePath = (zone: string) => `${HOSTINGER_DNS_ZONES_PATH}/${encodeURIComponent(zone)}`

  async function getZone(zone: string): Promise<Result<HostingerRecordSet[]>> {
    const operation = HOSTINGER_OPERATION_COPY.readZone(zone)
    const response = await send({
      operation,
      zone,
      method: "GET",
      path: zonePath(zone),
      idempotent: true,
    })
    if (!response.ok) {
      return response
    }
    const parsed = hostingerZoneSchema.safeParse(response.data)
    return parsed.success
      ? succeed(parsed.data)
      : fail(HOSTINGER_ERROR_MESSAGES.unexpectedResponse(operation))
  }

  async function validateZone(zone: string, update: HostingerZoneUpdate): Promise<Result> {
    const response = await send({
      operation: HOSTINGER_OPERATION_COPY.validateZone(zone),
      zone,
      method: "POST",
      path: `${zonePath(zone)}${HOSTINGER_VALIDATE_SUFFIX}`,
      body: update,
      idempotent: true,
    })
    return response.ok ? succeed() : response
  }

  async function updateZone(zone: string, update: HostingerZoneUpdate): Promise<Result> {
    const response = await send({
      operation: HOSTINGER_OPERATION_COPY.updateZone(zone),
      zone,
      method: "PUT",
      path: zonePath(zone),
      body: update,
      idempotent: update.overwrite,
    })
    return response.ok ? succeed() : response
  }

  async function deleteRecordSets(zone: string, filters: HostingerRecordFilter[]): Promise<Result> {
    const response = await send({
      operation: HOSTINGER_OPERATION_COPY.deleteRecords(zone),
      zone,
      method: "DELETE",
      path: zonePath(zone),
      body: { filters },
      idempotent: true,
    })
    return response.ok ? succeed() : response
  }

  return { getZone, validateZone, updateZone, deleteRecordSets }
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300
}

function isTransient(status: number): boolean {
  return HOSTINGER_TRANSIENT_STATUSES.some((transient) => transient === status)
}

function isRetryable(status: number, idempotent: boolean): boolean {
  return status === HTTP_STATUS.tooManyRequests || (idempotent && isTransient(status))
}

function parseRetryAfter(value: string | undefined, now: number): number | undefined {
  if (value === undefined || value.trim() === "") {
    return undefined
  }
  const seconds = Number(value)
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * MILLISECONDS_PER_SECOND)
  }
  const date = Date.parse(value)
  return Number.isNaN(date) ? undefined : Math.max(0, date - now)
}
