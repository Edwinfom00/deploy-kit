import { join } from "node:path"
import {
  CREDENTIALS_APP_DIRECTORY,
  CREDENTIALS_HOME_ENV_VAR,
} from "@/modules/credentials/constants"

export function resolveCredentialsDirectory(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  homeDirectory: string,
): string {
  const override = env[CREDENTIALS_HOME_ENV_VAR]
  if (override) {
    return override
  }
  if (platform === "win32") {
    return join(env.APPDATA ?? join(homeDirectory, "AppData", "Roaming"), CREDENTIALS_APP_DIRECTORY)
  }
  return join(env.XDG_CONFIG_HOME ?? join(homeDirectory, ".config"), CREDENTIALS_APP_DIRECTORY)
}
