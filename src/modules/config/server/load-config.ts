import { resolve } from "node:path"
import { readTextFileIfExists } from "@/lib/files"
import { errorMessage, fail, succeed, type Result } from "@/lib/result"
import type { LoadedConfig } from "@/modules/config/@types"
import { CONFIG_ERROR_MESSAGES } from "@/modules/config/constants"
import { parseConfig } from "@/modules/config/server/parse-config"

export async function loadConfig(cwd: string, configPath: string): Promise<Result<LoadedConfig>> {
  const path = resolve(cwd, configPath)
  let source: string | undefined
  try {
    source = await readTextFileIfExists(path)
  } catch (error) {
    return fail(CONFIG_ERROR_MESSAGES.unreadable(path, errorMessage(error)))
  }
  if (source === undefined) {
    return fail(CONFIG_ERROR_MESSAGES.notFound(path))
  }
  const parsed = parseConfig(source, path)
  return parsed.ok ? succeed({ path, config: parsed.data }) : parsed
}
