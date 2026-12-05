import type { AppSecrets } from "@/modules/credentials/@types"
import { Secret } from "@/modules/credentials/server/secret"

export function createAppSecrets(env: NodeJS.ProcessEnv): AppSecrets {
  return {
    get(name) {
      const value = env[name]
      return value === undefined || value === "" ? undefined : new Secret(value)
    },
  }
}
