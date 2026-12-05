import { fail, succeed, type Result } from "@/lib/result"
import type { DeployKitConfig, SelectedEnvironment } from "@/modules/config/@types"
import { CONFIG_ERROR_MESSAGES } from "@/modules/config/constants"

export function selectEnvironment(
  config: DeployKitConfig,
  requestedName: string | undefined,
): Result<SelectedEnvironment> {
  const names = Object.keys(config.environments)
  const name = requestedName ?? (names.length === 1 ? names[0] : undefined)
  if (name === undefined) {
    return fail(CONFIG_ERROR_MESSAGES.environmentRequired(names))
  }
  const environment = config.environments[name]
  if (environment === undefined) {
    return fail(CONFIG_ERROR_MESSAGES.unknownEnvironment(name, names))
  }
  return succeed({ name, environment })
}
