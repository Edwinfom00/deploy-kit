import type { z } from "zod"
import type { Result } from "@/lib/result"
import type { CREDENTIAL_KEYS } from "@/modules/credentials/constants"
import type { Secret } from "@/modules/credentials/server/secret"
import type { credentialStoreFileSchema } from "@/modules/credentials/validators/credential-schemas"

export type CredentialKey = (typeof CREDENTIAL_KEYS)[number]

export type CredentialStoreFile = z.infer<typeof credentialStoreFileSchema>

export type CredentialSource = "env" | "store" | "missing"

export type CredentialStatus = {
  key: CredentialKey
  envVar: string
  source: CredentialSource
}

export type CredentialStore = {
  readonly path: string
  read(): Promise<Result<CredentialStoreFile["credentials"]>>
  set(key: unknown, value: unknown): Promise<Result<CredentialKey>>
  remove(key: unknown): Promise<Result<boolean>>
}

export type CredentialResolver = {
  resolve(key: CredentialKey): Promise<Result<Secret>>
  status(): Promise<Result<CredentialStatus[]>>
}

export type AppSecrets = {
  get(name: string): Secret | undefined
}
