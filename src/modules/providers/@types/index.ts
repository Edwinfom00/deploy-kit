import type { z } from "zod"
import type { Output } from "@/lib/output"
import type { Result } from "@/lib/result"
import type { CredentialResolver } from "@/modules/credentials"
import type { CHANGE_ACTIONS, DNS_RECORD_TYPES, PROVIDER_IDS } from "@/modules/providers/constants"
import type {
  DEFAULT_HOSTINGER_DNS_POLICY,
  HOSTINGER_DELEGATION_TYPE,
  HTTP_METHODS,
} from "@/modules/providers/constants/hostinger"
import type { changeSchema, dnsRecordSchema } from "@/modules/providers/validators/change-schema"
import type { dnsChangeSchema } from "@/modules/providers/validators/dns-change-schemas"
import type {
  hostingerRecordSetSchema,
  hostingerZoneUpdateSchema,
} from "@/modules/providers/validators/hostinger-schemas"

export type ProviderId = (typeof PROVIDER_IDS)[number]

export type ChangeAction = (typeof CHANGE_ACTIONS)[number]

export type Change = z.infer<typeof changeSchema>

export type DnsRecordType = (typeof DNS_RECORD_TYPES)[number]

export type DnsRecord = z.infer<typeof dnsRecordSchema>

export type GhcrDesiredState = {
  image: string
}

export type GitHubDesiredState = {
  repository: string
  branch: string
  workflowPath: string
  image: string
  actionsSecrets: string[]
}

export type DokployDesiredState = {
  url: string
  project: string
  application: string
  image: string
  port: number
  env: Record<string, string>
  secretNames: string[]
  domains: string[]
}

export type DnsZoneDesiredState = {
  zone: string
  records: DnsRecord[]
}

export type DnsDesiredState = {
  zones: DnsZoneDesiredState[]
}

export type DesiredState = {
  ghcr: GhcrDesiredState
  github: GitHubDesiredState
  dokploy: DokployDesiredState
  dns: DnsDesiredState
}

export type ProviderOutput = Pick<Output, "info" | "warn">

export type ProviderContext = {
  environment: string
  credentials: CredentialResolver
  output?: ProviderOutput
  signal?: AbortSignal
}

export type Provider<TDesired> = {
  readonly id: ProviderId
  plan(desired: TDesired, context: ProviderContext): Promise<Result<Change[]>>
  apply(change: Change, context: ProviderContext): Promise<Result>
}

export type ProviderSet = {
  [TProvider in ProviderId]: Provider<DesiredState[TProvider]>
}

export type DnsChange = z.infer<typeof dnsChangeSchema>

export type HttpMethod = (typeof HTTP_METHODS)[number]

export type HttpRequest = {
  method: HttpMethod
  url: string
  headers: Record<string, string>
  body?: string
  signal?: AbortSignal
}

export type HttpResponse = {
  status: number
  headers: Record<string, string>
  body: unknown
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>

export type DnsLookupType = DnsRecordType | typeof HOSTINGER_DELEGATION_TYPE

export type DnsLookup = {
  query(name: string, type: DnsLookupType, servers?: readonly string[]): Promise<string[]>
}

export type Sleep = (milliseconds: number) => Promise<void>

export type HostingerDnsPolicy = typeof DEFAULT_HOSTINGER_DNS_POLICY

export type HostingerRecordSet = z.infer<typeof hostingerRecordSetSchema>

export type HostingerZoneUpdate = z.infer<typeof hostingerZoneUpdateSchema>

export type ResolverAnswer = {
  resolver: string
  values: string[]
  matches: boolean
  error?: string
}

export type PropagationReport = {
  authoritative: ResolverAnswer[]
  publicResolvers: ResolverAnswer[]
}
