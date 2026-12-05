import type { z } from "zod"
import type { Output } from "@/lib/output"
import type { Result } from "@/lib/result"
import type { AppSecrets, CredentialResolver, Secret } from "@/modules/credentials"
import type {
  CHANGE_ACTIONS,
  CHANGE_STAGES,
  DNS_RECORD_TYPES,
  PROVIDER_IDS,
} from "@/modules/providers/constants"
import type { DEFAULT_DOKPLOY_POLICY } from "@/modules/providers/constants/dokploy"
import type {
  DEFAULT_HOSTINGER_DNS_POLICY,
  HOSTINGER_DELEGATION_TYPE,
} from "@/modules/providers/constants/hostinger"
import type { HTTP_METHODS } from "@/modules/providers/constants/http"
import type { changeSchema, dnsRecordSchema } from "@/modules/providers/validators/change-schema"
import type { dnsChangeSchema } from "@/modules/providers/validators/dns-change-schemas"
import type {
  dokployChangeSchema,
  imageReferenceSchema,
} from "@/modules/providers/validators/dokploy-change-schemas"
import type {
  dokployApplicationSchema,
  dokployDeploymentSchema,
  dokployDomainSchema,
  dokployEnvironmentSchema,
  dokployProjectSchema,
} from "@/modules/providers/validators/dokploy-schemas"
import type {
  hostingerRecordSetSchema,
  hostingerZoneUpdateSchema,
} from "@/modules/providers/validators/hostinger-schemas"

export type ProviderId = (typeof PROVIDER_IDS)[number]

export type ChangeAction = (typeof CHANGE_ACTIONS)[number]

export type ChangeStage = (typeof CHANGE_STAGES)[number]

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

export type ImageReference = z.infer<typeof imageReferenceSchema>

export type DokployImage = ImageReference & {
  username: string
}

export type DokployDomain = {
  host: string
  zone: string
  record: DnsRecord
}

export type DokployDesiredState = {
  url: string
  project: string
  environment: string
  application: string
  serverId: string | null
  image: DokployImage
  port: number
  https: boolean
  env: Record<string, string>
  secretNames: string[]
  domains: DokployDomain[]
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
  appSecrets: AppSecrets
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

export type RetryPolicy = {
  maxAttempts: number
  baseDelayMs: number
  maxDelayMs: number
}

export type PollSchedule = {
  attempts: number
  intervalMs: number
}

export type HostingerDnsPolicy = typeof DEFAULT_HOSTINGER_DNS_POLICY

export type PropagationPolicy = Pick<HostingerDnsPolicy, "authoritative" | "publicResolvers">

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

export type RegistryCredential = {
  username: string
  password: Secret
}

export type ImageRegistry = {
  imageExists(
    image: ImageReference,
    credential: RegistryCredential | undefined,
    signal?: AbortSignal,
  ): Promise<Result<boolean>>
}

export type DokployPolicy = typeof DEFAULT_DOKPLOY_POLICY

export type DokployProject = z.infer<typeof dokployProjectSchema>

export type DokployEnvironment = z.infer<typeof dokployEnvironmentSchema>

export type DokployApplication = z.infer<typeof dokployApplicationSchema>

export type DokployRemoteDomain = z.infer<typeof dokployDomainSchema>

export type DokployDeployment = z.infer<typeof dokployDeploymentSchema>

export type DokployChange = z.infer<typeof dokployChangeSchema>

export type DokployPayload = DokployChange["payload"]

export type DokployTarget = DokployPayload["target"]
