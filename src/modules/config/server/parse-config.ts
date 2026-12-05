import { parse } from "yaml"
import { toFieldErrors } from "@/lib/zod-errors"
import { errorMessage, fail, succeed, type Result } from "@/lib/result"
import type { DeployKitConfig } from "@/modules/config/@types"
import { CONFIG_ERROR_MESSAGES } from "@/modules/config/constants"
import { configSchema } from "@/modules/config/validators/config-schema"

export function parseConfig(source: string, path: string): Result<DeployKitConfig> {
  let document: unknown
  try {
    document = parse(source)
  } catch (error) {
    return fail(CONFIG_ERROR_MESSAGES.invalidYaml(path, errorMessage(error)))
  }
  const parsed = configSchema.safeParse(document)
  if (!parsed.success) {
    return fail(CONFIG_ERROR_MESSAGES.invalidConfig(path), toFieldErrors(parsed.error))
  }
  return succeed(parsed.data)
}
