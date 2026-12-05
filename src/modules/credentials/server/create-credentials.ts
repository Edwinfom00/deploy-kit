import { homedir } from "node:os"
import type { CredentialResolver, CredentialStore } from "@/modules/credentials/@types"
import { createCredentialResolver } from "@/modules/credentials/server/credential-resolver"
import { createCredentialStore } from "@/modules/credentials/server/credential-store"
import { resolveCredentialsDirectory } from "@/modules/credentials/server/credentials-directory"

export function createCredentials(env: NodeJS.ProcessEnv): {
  store: CredentialStore
  resolver: CredentialResolver
} {
  const store = createCredentialStore(resolveCredentialsDirectory(env, process.platform, homedir()))
  return { store, resolver: createCredentialResolver(env, store) }
}
