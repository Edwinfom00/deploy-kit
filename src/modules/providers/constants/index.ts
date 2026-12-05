export const PROVIDER_IDS = ["ghcr", "github", "dokploy", "dns"] as const

export const CHANGE_ACTIONS = ["create", "update", "delete"] as const

export const CHANGE_STAGES = ["provision", "finalize"] as const

export const DEFAULT_CHANGE_STAGE = "provision"

export const DNS_RECORD_TYPES = ["A", "AAAA", "CNAME", "TXT"] as const

export const DNS_APEX_NAME = "@"

export const DESTRUCTIVE_DNS_ACTIONS = ["update", "delete"] as const

export const PROVIDER_ERROR_MESSAGES = {
  notImplemented: (provider: string) =>
    `The ${provider} provider integration is not implemented yet. M0 ships the contracts only.`,
} as const

export const CHANGE_COPY = {
  createRecord: (type: string, fqdn: string, value: string) => `Create ${type} ${fqdn} -> ${value}`,
  updateRecord: (type: string, fqdn: string, previous: string, value: string) =>
    `Update ${type} ${fqdn} from ${previous} to ${value}`,
  deleteRecord: (type: string, fqdn: string, value: string) =>
    `Delete conflicting ${type} ${fqdn} -> ${value}`,
} as const
