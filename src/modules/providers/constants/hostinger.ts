export const HOSTINGER_API_BASE_URL = "https://developers.hostinger.com"
export const HOSTINGER_DNS_ZONES_PATH = "/api/dns/v1/zones"
export const HOSTINGER_VALIDATE_SUFFIX = "/validate"
export const HOSTINGER_CREDENTIAL_KEY = "hostinger"
export const HOSTINGER_USER_AGENT = "deploy-kit"
export const HTTP_REQUEST_TIMEOUT_MS = 30_000

export const HTTP_METHODS = ["GET", "PUT", "POST", "DELETE"] as const

export const HTTP_STATUS = {
  unauthorized: 401,
  notFound: 404,
  unprocessable: 422,
  tooManyRequests: 429,
} as const

export const HOSTINGER_TRANSIENT_STATUSES = [429, 500, 502, 503, 504] as const

export const HOSTINGER_DELEGATION_TYPE = "NS"
export const HOSTINGER_ALIAS_TYPE = "ALIAS"

export const DEFAULT_HOSTINGER_DNS_POLICY = {
  retry: { maxAttempts: 4, baseDelayMs: 1_000, maxDelayMs: 30_000 },
  verify: { attempts: 5, intervalMs: 2_000 },
  authoritative: { attempts: 10, intervalMs: 6_000 },
  publicResolvers: { attempts: 3, intervalMs: 5_000 },
}

export const PUBLIC_DNS_RESOLVERS = [
  { name: "Google", servers: ["8.8.8.8", "8.8.4.4"] },
  { name: "Cloudflare", servers: ["1.1.1.1", "1.0.0.1"] },
] as const

export const DNS_LOOKUP_TIMEOUT_MS = 5_000
export const DNS_LOOKUP_TRIES = 2
export const DNS_EMPTY_ANSWER_CODES = ["ENODATA", "ENOTFOUND"] as const

export const DNS_TTL_RANGE = { min: 60, max: 86_400 } as const
export const DNS_HOSTNAME_PATTERN =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
export const DNS_RECORD_NAME_PATTERN =
  /^(@|[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?(\.[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?)*)$/

export const HOSTINGER_OPERATION_COPY = {
  readZone: (zone: string) => `reading the ${zone} zone`,
  validateZone: (zone: string) => `validating records for ${zone}`,
  updateZone: (zone: string) => `updating records in ${zone}`,
  deleteRecords: (zone: string) => `deleting records in ${zone}`,
} as const

export const HOSTINGER_ERROR_MESSAGES = {
  unauthorized:
    'Hostinger rejected the API token. Check HOSTINGER_API_TOKEN or run "deploy-kit credentials set hostinger".',
  zoneNotFound: (zone: string) =>
    `The DNS zone ${zone} was not found in the Hostinger account. Check that the domain belongs to this account and uses Hostinger DNS.`,
  rejected: (operation: string, status: number, message: string) =>
    `Hostinger rejected ${operation} (HTTP ${status}): ${message}`,
  unavailable: (operation: string, status: number, attempts: number) =>
    `Hostinger kept failing while ${operation}: HTTP ${status} after ${attempts} attempt(s).`,
  network: (operation: string, reason: string, attempts: number) =>
    `Could not reach Hostinger while ${operation} after ${attempts} attempt(s): ${reason}`,
  withCorrelation: (message: string, correlationId: string) =>
    `${message} (correlation id ${correlationId})`,
  noMessage: "no message",
  unexpectedResponse: (operation: string) =>
    `Hostinger returned an unexpected response while ${operation}.`,
  conflicts: (zone: string, conflicts: string[]) =>
    `The ${zone} zone has records that deploy-kit will not change:\n  ${conflicts.join("\n  ")}`,
  disabledRecord: (type: string, fqdn: string) =>
    `${type} ${fqdn} is disabled in Hostinger. Enable or delete it in hPanel, then plan again.`,
  cannotCoexist: (type: string, fqdn: string, desiredType: string) =>
    `${type} ${fqdn} cannot coexist with the desired ${desiredType} record, and deploy-kit only changes A, AAAA, CNAME and TXT records.`,
  delegated: (fqdn: string, delegation: string) =>
    `${fqdn} is at or below ${delegation}, which NS records delegate to other nameservers.`,
  invalidChange: (changeId: string) => `Change ${changeId} is not a valid Hostinger DNS change.`,
  invalidRecordValue: (type: string) => `The value is not valid for a ${type} record.`,
  invalidRecordName: "The record name is not a valid zone-relative name.",
  invalidTtl: `The TTL must be between ${DNS_TTL_RANGE.min} and ${DNS_TTL_RANGE.max} seconds.`,
  mixedRecordSet: "Every deleted record must share one name and type.",
  drifted: (changeId: string) =>
    `The remote records for ${changeId} changed after the plan was made. Nothing was modified. Run "deploy-kit deploy" to plan again.`,
  notVerified: (changeId: string, attempts: number) =>
    `Hostinger accepted ${changeId}, but the zone did not show the expected records after ${attempts} check(s).`,
  noNameservers: (zone: string) => `Could not find the authoritative nameservers of ${zone}.`,
  lookupFailed: (zone: string, reason: string) =>
    `Could not look up the nameservers of ${zone}: ${reason}`,
  notAuthoritative: (type: string, fqdn: string, answers: string) =>
    `The authoritative nameservers do not serve ${type} ${fqdn} yet (${answers}). Check that the domain uses Hostinger nameservers, then run "deploy-kit resume".`,
} as const

export const DNS_PROPAGATION_COPY = {
  answer: (resolver: string, values: string[], error: string | undefined) =>
    `${resolver}: ${error ?? (values.length > 0 ? values.join(", ") : "no answer")}`,
  authoritative: (type: string, fqdn: string, nameservers: string[]) =>
    `  dns ${type} ${fqdn} is served by ${nameservers.join(", ")}`,
  publicPropagated: (type: string, fqdn: string, resolvers: string[]) =>
    `  dns ${type} ${fqdn} is visible on ${resolvers.join(", ")}`,
  publicPending: (type: string, fqdn: string, answer: string) =>
    `  dns ${type} ${fqdn} is not visible yet on ${answer}. Cached answers expire within the previous TTL.`,
} as const
