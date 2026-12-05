import type { Secret } from "@/modules/credentials"
import type { HttpResponse, RetryPolicy, Sleep } from "@/modules/providers/@types"
import {
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
  TRANSIENT_HTTP_STATUSES,
} from "@/modules/providers/constants/http"

export type Exchange =
  { kind: "response"; response: HttpResponse } | { kind: "error"; reason: string }

export type FinalExchange = Exchange & { attempts: number }

export type RetryOptions = {
  retry: RetryPolicy
  sleep: Sleep
  idempotent: boolean
  now?: () => number
}

export async function exchangeWithRetry(
  exchange: () => Promise<Exchange>,
  options: RetryOptions,
): Promise<FinalExchange> {
  const now = options.now ?? Date.now
  for (let attempt = 1; ; attempt += 1) {
    const outcome = await exchange()
    if (outcome.kind === "response" && isSuccessStatus(outcome.response.status)) {
      return { ...outcome, attempts: attempt }
    }
    const canRetry =
      attempt < options.retry.maxAttempts &&
      (outcome.kind === "error"
        ? options.idempotent
        : isRetryableStatus(outcome.response.status, options.idempotent))
    if (!canRetry) {
      return { ...outcome, attempts: attempt }
    }
    const retryAfter =
      outcome.kind === "response" ? outcome.response.headers["retry-after"] : undefined
    await options.sleep(retryDelay(options.retry, attempt, parseRetryAfter(retryAfter, now())))
  }
}

export function isSuccessStatus(status: number): boolean {
  return status >= 200 && status < 300
}

export function isTransientStatus(status: number): boolean {
  return TRANSIENT_HTTP_STATUSES.some((transient) => transient === status)
}

function isRetryableStatus(status: number, idempotent: boolean): boolean {
  return status === HTTP_STATUS.tooManyRequests || (idempotent && isTransientStatus(status))
}

function retryDelay(retry: RetryPolicy, attempt: number, retryAfterMs: number | undefined): number {
  const exponential = retry.baseDelayMs * 2 ** (attempt - 1)
  return Math.min(Math.max(exponential, retryAfterMs ?? 0), retry.maxDelayMs)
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

export function redactSecrets(text: string, secrets: readonly Secret[]): string {
  return secrets.reduce((redacted, secret) => {
    const value = secret.reveal()
    return value === "" ? redacted : redacted.split(value).join(String(secret))
  }, text)
}
