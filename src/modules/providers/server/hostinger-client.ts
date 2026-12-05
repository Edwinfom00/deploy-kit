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
  HOSTINGER_USER_AGENT,
  HOSTINGER_VALIDATE_SUFFIX,
} from "@/modules/providers/constants/hostinger"
import { HTTP_STATUS } from "@/modules/providers/constants/http"
import {
  exchangeWithRetry,
  isSuccessStatus,
  isTransientStatus,
  redactSecrets,
  type Exchange,
} from "@/modules/providers/server/http-retry"
import {
  hostingerErrorSchema,
  hostingerZoneSchema,
} from "@/modules/providers/validators/hostinger-schemas"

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

export function createHostingerClient(options: HostingerClientOptions): HostingerClient {
  function redact(text: string): string {
    return redactSecrets(text, [options.token])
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
    if (isTransientStatus(response.status)) {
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

  async function send(request: HostingerRequest): Promise<Result<unknown>> {
    const outcome = await exchangeWithRetry(() => exchange(request), {
      retry: options.retry,
      sleep: options.sleep,
      idempotent: request.idempotent,
      now: options.now,
    })
    if (outcome.kind === "error") {
      return fail(
        HOSTINGER_ERROR_MESSAGES.network(request.operation, outcome.reason, outcome.attempts),
      )
    }
    return isSuccessStatus(outcome.response.status)
      ? succeed(outcome.response.body)
      : describeFailure(request, outcome.response, outcome.attempts)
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
