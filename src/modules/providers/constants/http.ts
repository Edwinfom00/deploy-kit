export const HTTP_REQUEST_TIMEOUT_MS = 30_000

export const HTTP_METHODS = ["GET", "HEAD", "PUT", "POST", "DELETE"] as const

export const HTTP_STATUS = {
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  unprocessable: 422,
  tooManyRequests: 429,
} as const

export const TRANSIENT_HTTP_STATUSES = [429, 500, 502, 503, 504] as const

export const MILLISECONDS_PER_SECOND = 1_000
