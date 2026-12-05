import { resolve } from "node:path"
import { readTextFileIfExists, writeFileAtomic } from "@/lib/files"
import { errorMessage, fail, succeed, type Result } from "@/lib/result"
import { CONFIG_ERROR_MESSAGES, CONFIG_TEMPLATE } from "@/modules/config/constants"

export async function writeConfigTemplate(
  cwd: string,
  configPath: string,
  force: boolean,
): Promise<Result<string>> {
  const path = resolve(cwd, configPath)
  try {
    if (!force && (await readTextFileIfExists(path)) !== undefined) {
      return fail(CONFIG_ERROR_MESSAGES.alreadyExists(path))
    }
    await writeFileAtomic(path, CONFIG_TEMPLATE)
    return succeed(path)
  } catch (error) {
    return fail(CONFIG_ERROR_MESSAGES.writeFailed(path, errorMessage(error)))
  }
}
