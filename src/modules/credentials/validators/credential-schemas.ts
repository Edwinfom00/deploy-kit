import { z } from "zod"
import {
  CREDENTIAL_KEYS,
  CREDENTIALS_ERROR_MESSAGES,
  CREDENTIALS_STORE_VERSION,
} from "@/modules/credentials/constants"

export const credentialKeySchema = z.enum(CREDENTIAL_KEYS, {
  error: (issue) => CREDENTIALS_ERROR_MESSAGES.unknownKey(String(issue.input)),
})

export const credentialValueSchema = z.string().trim().min(1, CREDENTIALS_ERROR_MESSAGES.emptyValue)

export const credentialStoreFileSchema = z.strictObject({
  version: z.literal(CREDENTIALS_STORE_VERSION),
  credentials: z.partialRecord(credentialKeySchema, credentialValueSchema),
})
