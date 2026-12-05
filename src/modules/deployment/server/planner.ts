import { fingerprint } from "@/lib/canonical-json"
import { errorMessage, fail, succeed, type Result } from "@/lib/result"
import {
  CHANGE_STAGES,
  DEFAULT_CHANGE_STAGE,
  DESTRUCTIVE_DNS_ACTIONS,
  PROVIDER_IDS,
  type Change,
  type DesiredState,
  type ProviderContext,
  type ProviderId,
  type ProviderSet,
} from "@/modules/providers"
import type { Plan } from "@/modules/deployment/@types"
import { DEPLOYMENT_ERROR_MESSAGES } from "@/modules/deployment/constants"

export async function createPlan(
  providers: ProviderSet,
  desired: DesiredState,
  context: ProviderContext,
): Promise<Result<Plan>> {
  const changes: Change[] = []
  for (const id of PROVIDER_IDS) {
    const planned = await planProvider(providers, desired, id, context)
    if (!planned.ok) {
      return planned
    }
    changes.push(...planned.data.map(enforceDestructiveDnsPolicy))
  }
  const ordered = orderByStage(changes)
  return succeed({
    environment: context.environment,
    fingerprint: fingerprint(ordered),
    changes: ordered,
  })
}

function orderByStage(changes: Change[]): Change[] {
  return CHANGE_STAGES.flatMap((stage) =>
    changes.filter((change) => (change.stage ?? DEFAULT_CHANGE_STAGE) === stage),
  )
}

async function planProvider<TProvider extends ProviderId>(
  providers: ProviderSet,
  desired: DesiredState,
  id: TProvider,
  context: ProviderContext,
): Promise<Result<Change[]>> {
  try {
    const planned = await providers[id].plan(desired[id], context)
    return planned.ok ? planned : fail(DEPLOYMENT_ERROR_MESSAGES.planFailed(id, planned.message))
  } catch (error) {
    return fail(DEPLOYMENT_ERROR_MESSAGES.planFailed(id, errorMessage(error)))
  }
}

export function enforceDestructiveDnsPolicy(change: Change): Change {
  const isDestructiveDns =
    change.provider === "dns" && DESTRUCTIVE_DNS_ACTIONS.some((action) => action === change.action)
  return isDestructiveDns && !change.destructive ? { ...change, destructive: true } : change
}
