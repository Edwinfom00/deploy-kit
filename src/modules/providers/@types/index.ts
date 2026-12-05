import type { z } from "zod"
import type { Result } from "@/lib/result"
import type { CredentialResolver } from "@/modules/credentials"
import type { CHANGE_ACTIONS, DNS_RECORD_TYPES, PROVIDER_IDS } from "@/modules/providers/constants"
import type { changeSchema, dnsRecordSchema } from "@/modules/providers/validators/change-schema"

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

export type ProviderContext = {
  environment: string
  credentials: CredentialResolver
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
