import { fail, succeed, type Result } from "@/lib/result"
import type {
  CredentialKey,
  CredentialResolver,
  CredentialSource,
  CredentialStatus,
  CredentialStore,
} from "@/modules/credentials/@types"
import {
  CREDENTIAL_ENV_VARS,
  CREDENTIAL_KEYS,
  CREDENTIALS_ERROR_MESSAGES,
} from "@/modules/credentials/constants"
import { Secret } from "@/modules/credentials/server/secret"

export function createCredentialResolver(
  env: NodeJS.ProcessEnv,
  store: CredentialStore,
): CredentialResolver {
  function fromEnv(key: CredentialKey): string | undefined {
    const value = env[CREDENTIAL_ENV_VARS[key]]?.trim()
    return value ? value : undefined
  }

  async function resolve(key: CredentialKey): Promise<Result<Secret>> {
    const envValue = fromEnv(key)
    if (envValue !== undefined) {
      return succeed(new Secret(envValue))
    }
    const stored = await store.read()
    if (!stored.ok) {
      return stored
    }
    const storedValue = stored.data[key]
    return storedValue === undefined
      ? fail(CREDENTIALS_ERROR_MESSAGES.missing(key, CREDENTIAL_ENV_VARS[key]))
      : succeed(new Secret(storedValue))
  }

  async function status(): Promise<Result<CredentialStatus[]>> {
    const stored = await store.read()
    if (!stored.ok) {
      return stored
    }
    return succeed(
      CREDENTIAL_KEYS.map((key) => {
        const source: CredentialSource =
          fromEnv(key) !== undefined ? "env" : stored.data[key] !== undefined ? "store" : "missing"
        return { key, envVar: CREDENTIAL_ENV_VARS[key], source }
      }),
    )
  }

  return { resolve, status }
}
