import { dirname } from "node:path"
import { fail, succeed, type Result } from "@/lib/result"
import { loadConfig, selectEnvironment } from "@/modules/config"
import { createAppSecrets, createCredentials } from "@/modules/credentials"
import type { ProviderContext, ProviderOutput, ProviderSet } from "@/modules/providers"
import type { Plan, RunState, RunStore } from "@/modules/deployment/@types"
import { DEPLOYMENT_ERROR_MESSAGES } from "@/modules/deployment/constants"
import { buildDesiredState } from "@/modules/deployment/server/desired-state"
import { createPlan } from "@/modules/deployment/server/planner"
import { createRunStore } from "@/modules/deployment/server/run-store"

export type DeploymentRequest = {
  cwd: string
  env: NodeJS.ProcessEnv
  configPath: string
  environment: string | undefined
  output?: ProviderOutput
}

export type PreparedDeployment = {
  plan: Plan
  context: ProviderContext
  store: RunStore
  previous: RunState | undefined
}

type DeploymentTarget = {
  environment: string
  context: ProviderContext
  store: RunStore
  previous: RunState | undefined
}

async function resolveTarget(
  request: DeploymentRequest,
): Promise<Result<DeploymentTarget & { desired: ReturnType<typeof buildDesiredState> }>> {
  const loaded = await loadConfig(request.cwd, request.configPath)
  if (!loaded.ok) {
    return loaded
  }
  const selected = selectEnvironment(loaded.data.config, request.environment)
  if (!selected.ok) {
    return selected
  }
  const store = createRunStore(dirname(loaded.data.path))
  const previous = await store.load(selected.data.name)
  if (!previous.ok) {
    return previous
  }
  const { resolver } = createCredentials(request.env)
  return succeed({
    environment: selected.data.name,
    context: {
      environment: selected.data.name,
      credentials: resolver,
      appSecrets: createAppSecrets(request.env),
      output: request.output,
    },
    store,
    previous: previous.data,
    desired: buildDesiredState(loaded.data.config, selected.data),
  })
}

export async function prepareDeployment(
  request: DeploymentRequest,
  providers: ProviderSet,
): Promise<Result<PreparedDeployment>> {
  const target = await resolveTarget(request)
  if (!target.ok) {
    return target
  }
  const plan = await createPlan(providers, target.data.desired, target.data.context)
  if (!plan.ok) {
    return plan
  }
  const { context, store, previous } = target.data
  return succeed({ plan: plan.data, context, store, previous })
}

export async function prepareResume(
  request: DeploymentRequest,
): Promise<Result<PreparedDeployment>> {
  const target = await resolveTarget(request)
  if (!target.ok) {
    return target
  }
  const { environment, context, store, previous } = target.data
  if (previous === undefined || previous.status === "completed") {
    return fail(DEPLOYMENT_ERROR_MESSAGES.nothingToResume(environment))
  }
  const plan: Plan = { environment, fingerprint: previous.fingerprint, changes: previous.changes }
  return succeed({ plan, context, store, previous })
}

export async function loadRunState(
  request: DeploymentRequest,
): Promise<Result<{ environment: string; state: RunState | undefined }>> {
  const target = await resolveTarget(request)
  return target.ok
    ? succeed({ environment: target.data.environment, state: target.data.previous })
    : target
}
