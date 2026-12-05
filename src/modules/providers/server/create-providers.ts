import { setTimeout as delay } from "node:timers/promises"
import type { ProviderSet } from "@/modules/providers/@types"
import { createNodeDnsLookup } from "@/modules/providers/server/dns-lookup"
import { createHostingerDnsProvider } from "@/modules/providers/server/hostinger-dns-provider"
import { createFetchTransport } from "@/modules/providers/server/http-transport"
import { createUnimplementedProvider } from "@/modules/providers/server/unimplemented-providers"

export function createProviders(): ProviderSet {
  return {
    ghcr: createUnimplementedProvider("ghcr"),
    github: createUnimplementedProvider("github"),
    dokploy: createUnimplementedProvider("dokploy"),
    dns: createHostingerDnsProvider({
      transport: createFetchTransport(),
      lookup: createNodeDnsLookup(),
      sleep: async (milliseconds) => {
        await delay(milliseconds)
      },
    }),
  }
}
