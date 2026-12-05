import { fail } from "@/lib/result"
import type { Provider, ProviderId } from "@/modules/providers/@types"
import { PROVIDER_ERROR_MESSAGES } from "@/modules/providers/constants"

export function createUnimplementedProvider<TDesired>(id: ProviderId): Provider<TDesired> {
  const notImplemented = async () => fail(PROVIDER_ERROR_MESSAGES.notImplemented(id))
  return { id, plan: notImplemented, apply: notImplemented }
}
