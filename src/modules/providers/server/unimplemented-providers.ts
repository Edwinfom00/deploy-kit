import { fail } from "@/lib/result"
import type { Provider, ProviderId, ProviderSet } from "@/modules/providers/@types"
import { PROVIDER_ERROR_MESSAGES } from "@/modules/providers/constants"

function createUnimplementedProvider<TDesired>(id: ProviderId): Provider<TDesired> {
  const notImplemented = async () => fail(PROVIDER_ERROR_MESSAGES.notImplemented(id))
  return { id, plan: notImplemented, apply: notImplemented }
}

export function createProviders(): ProviderSet {
  return {
    ghcr: createUnimplementedProvider("ghcr"),
    github: createUnimplementedProvider("github"),
    dokploy: createUnimplementedProvider("dokploy"),
    dns: createUnimplementedProvider("dns"),
  }
}
