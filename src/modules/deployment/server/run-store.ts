import { join } from "node:path"
import { readTextFileIfExists, writeFileAtomic } from "@/lib/files"
import { errorMessage, fail, succeed, type Result } from "@/lib/result"
import type { RunState, RunStore } from "@/modules/deployment/@types"
import {
  DEPLOYMENT_ERROR_MESSAGES,
  RUNS_DIRECTORY,
  STATE_DIRECTORY,
} from "@/modules/deployment/constants"
import { runStateSchema } from "@/modules/deployment/validators/run-state-schema"

export function createRunStore(projectDirectory: string): RunStore {
  const pathFor = (environment: string) =>
    join(projectDirectory, STATE_DIRECTORY, RUNS_DIRECTORY, `${environment}.json`)

  async function load(environment: string): Promise<Result<RunState | undefined>> {
    const path = pathFor(environment)
    let source: string | undefined
    try {
      source = await readTextFileIfExists(path)
    } catch (error) {
      return fail(DEPLOYMENT_ERROR_MESSAGES.stateUnreadable(path, errorMessage(error)))
    }
    if (source === undefined) {
      return succeed(undefined)
    }
    try {
      const parsed = runStateSchema.safeParse(JSON.parse(source))
      return parsed.success
        ? succeed(parsed.data)
        : fail(DEPLOYMENT_ERROR_MESSAGES.stateCorrupt(path))
    } catch {
      return fail(DEPLOYMENT_ERROR_MESSAGES.stateCorrupt(path))
    }
  }

  async function save(state: RunState): Promise<Result> {
    const path = pathFor(state.environment)
    try {
      await writeFileAtomic(path, `${JSON.stringify(state, null, 2)}\n`)
      return succeed()
    } catch (error) {
      return fail(DEPLOYMENT_ERROR_MESSAGES.stateWriteFailed(path, errorMessage(error)))
    }
  }

  return { pathFor, load, save }
}
