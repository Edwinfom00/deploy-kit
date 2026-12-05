import { join } from "node:path"
import { readTextFileIfExists, writeFileAtomic } from "@/lib/files"
import { toFieldErrors } from "@/lib/zod-errors"
import { errorMessage, fail, succeed, type Result } from "@/lib/result"
import type {
  CredentialKey,
  CredentialStore,
  CredentialStoreFile,
} from "@/modules/credentials/@types"
import {
  CREDENTIALS_DIRECTORY_MODE,
  CREDENTIALS_ERROR_MESSAGES,
  CREDENTIALS_FILE_MODE,
  CREDENTIALS_FILE_NAME,
  CREDENTIALS_STORE_VERSION,
} from "@/modules/credentials/constants"
import {
  credentialKeySchema,
  credentialStoreFileSchema,
  credentialValueSchema,
} from "@/modules/credentials/validators/credential-schemas"

type StoredCredentials = CredentialStoreFile["credentials"]

export function createCredentialStore(directory: string): CredentialStore {
  const path = join(directory, CREDENTIALS_FILE_NAME)

  async function read(): Promise<Result<StoredCredentials>> {
    let source: string | undefined
    try {
      source = await readTextFileIfExists(path)
    } catch (error) {
      return fail(CREDENTIALS_ERROR_MESSAGES.readFailed(path, errorMessage(error)))
    }
    if (source === undefined) {
      return succeed({})
    }
    try {
      const parsed = credentialStoreFileSchema.safeParse(JSON.parse(source))
      return parsed.success
        ? succeed(parsed.data.credentials)
        : fail(CREDENTIALS_ERROR_MESSAGES.corruptStore(path), toFieldErrors(parsed.error))
    } catch {
      return fail(CREDENTIALS_ERROR_MESSAGES.corruptStore(path))
    }
  }

  async function write(credentials: StoredCredentials): Promise<Result> {
    const file: CredentialStoreFile = { version: CREDENTIALS_STORE_VERSION, credentials }
    try {
      await writeFileAtomic(path, `${JSON.stringify(file, null, 2)}\n`, {
        fileMode: CREDENTIALS_FILE_MODE,
        directoryMode: CREDENTIALS_DIRECTORY_MODE,
      })
      return succeed()
    } catch (error) {
      return fail(CREDENTIALS_ERROR_MESSAGES.writeFailed(path, errorMessage(error)))
    }
  }

  async function set(key: unknown, value: unknown): Promise<Result<CredentialKey>> {
    const parsedKey = credentialKeySchema.safeParse(key)
    if (!parsedKey.success) {
      return fail(CREDENTIALS_ERROR_MESSAGES.unknownKey(String(key)))
    }
    const parsedValue = credentialValueSchema.safeParse(value)
    if (!parsedValue.success) {
      return fail(CREDENTIALS_ERROR_MESSAGES.emptyValue)
    }
    const current = await read()
    if (!current.ok) {
      return current
    }
    const written = await write({ ...current.data, [parsedKey.data]: parsedValue.data })
    return written.ok ? succeed(parsedKey.data) : written
  }

  async function remove(key: unknown): Promise<Result<boolean>> {
    const parsedKey = credentialKeySchema.safeParse(key)
    if (!parsedKey.success) {
      return fail(CREDENTIALS_ERROR_MESSAGES.unknownKey(String(key)))
    }
    const current = await read()
    if (!current.ok) {
      return current
    }
    if (current.data[parsedKey.data] === undefined) {
      return succeed(false)
    }
    const { [parsedKey.data]: _removed, ...remaining } = current.data
    const written = await write(remaining)
    return written.ok ? succeed(true) : written
  }

  return { path, read, set, remove }
}
