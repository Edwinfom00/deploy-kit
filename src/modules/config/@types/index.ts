import type { z } from "zod"
import type {
  configSchema,
  domainSchema,
  environmentSchema,
} from "@/modules/config/validators/config-schema"

export type DeployKitConfig = z.infer<typeof configSchema>

export type EnvironmentConfig = z.infer<typeof environmentSchema>

export type DomainConfig = z.infer<typeof domainSchema>

export type LoadedConfig = {
  path: string
  config: DeployKitConfig
}

export type SelectedEnvironment = {
  name: string
  environment: EnvironmentConfig
}
