import { setTimeout as delay } from "node:timers/promises"
import type { ProviderSet, Sleep } from "@/modules/providers/@types"
import { DEFAULT_DOKPLOY_POLICY } from "@/modules/providers/constants/dokploy"
import { createNodeDnsLookup } from "@/modules/providers/server/dns-lookup"
import { createDokployProvider } from "@/modules/providers/server/dokploy-provider"
import { createHostingerDnsProvider } from "@/modules/providers/server/hostinger-dns-provider"
import { createFetchTransport } from "@/modules/providers/server/http-transport"
import { createOciRegistry } from "@/modules/providers/server/oci-registry"
import { createUnimplementedProvider } from "@/modules/providers/server/unimplemented-providers"

export function createProviders(): ProviderSet {
  const transport = createFetchTransport()
  const lookup = createNodeDnsLookup()
  const sleep: Sleep = async (milliseconds) => {
    await delay(milliseconds)
  }
  return {
    ghcr: createUnimplementedProvider("ghcr"),
    github: createUnimplementedProvider("github"),
    dokploy: createDokployProvider({
      transport,
      lookup,
      sleep,
      registry: createOciRegistry({ transport, sleep, retry: DEFAULT_DOKPLOY_POLICY.retry }),
    }),
    dns: createHostingerDnsProvider({ transport, lookup, sleep }),
  }
}
