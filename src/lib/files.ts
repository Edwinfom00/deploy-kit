import { randomBytes } from "node:crypto"
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { dirname } from "node:path"

export async function readTextFileIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8")
  } catch (error) {
    if (isMissingFileError(error)) {
      return undefined
    }
    throw error
  }
}

export async function writeFileAtomic(
  path: string,
  content: string,
  options: { fileMode?: number; directoryMode?: number } = {},
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: options.directoryMode })
  const temporaryPath = `${path}.${randomBytes(6).toString("hex")}.tmp`
  try {
    await writeFile(temporaryPath, content, { encoding: "utf8", mode: options.fileMode })
    await rename(temporaryPath, path)
    if (options.fileMode !== undefined) {
      await chmod(path, options.fileMode)
    }
  } catch (error) {
    await rm(temporaryPath, { force: true })
    throw error
  }
}

export function isMissingFileError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT"
}
