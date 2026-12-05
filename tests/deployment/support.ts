import { parseConfig, selectEnvironment } from "@/modules/config"
import {
  createAppSecrets,
  createCredentialResolver,
  createCredentialStore,
} from "@/modules/credentials"
import { buildDesiredState } from "@/modules/deployment"
import type { ProviderContext } from "@/modules/providers"
import { VALID_CONFIG_YAML } from "../support/fixtures"

export function productionDesiredState() {
  const parsed = parseConfig(VALID_CONFIG_YAML, "deploy-kit.yaml")
  if (!parsed.ok) throw new Error(parsed.message)
  const selected = selectEnvironment(parsed.data, "production")
  if (!selected.ok) throw new Error(selected.message)
  return buildDesiredState(parsed.data, selected.data)
}

export function providerContext(directory: string): ProviderContext {
  return {
    environment: "production",
    credentials: createCredentialResolver({}, createCredentialStore(directory)),
    appSecrets: createAppSecrets({}),
  }
}
