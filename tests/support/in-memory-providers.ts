import { fail, succeed } from "@/lib/result"
import {
  createChange,
  diffDnsZone,
  type Change,
  type DnsRecord,
  type Provider,
  type ProviderId,
  type ProviderSet,
} from "@/modules/providers"

export type InMemoryProviders = {
  providers: ProviderSet
  applied: Change[]
  failOn: Set<string>
  dnsRecords: Map<string, DnsRecord[]>
}

export function createInMemoryProviders(): InMemoryProviders {
  const applied: Change[] = []
  const failOn = new Set<string>()
  const dnsRecords = new Map<string, DnsRecord[]>()

  const apply = async (change: Change) => {
    if (failOn.has(change.id)) {
      return fail(`simulated failure for ${change.id}`)
    }
    applied.push(change)
    return succeed()
  }

  const single = <TDesired>(
    id: ProviderId,
    resource: (desired: TDesired) => string,
  ): Provider<TDesired> => ({
    id,
    plan: async (desired) =>
      succeed([
        createChange({
          provider: id,
          action: "create",
          resource: resource(desired),
          summary: `Ensure ${resource(desired)}`,
          destructive: false,
          payload: {},
        }),
      ]),
    apply,
  })

  const providers: ProviderSet = {
    ghcr: single("ghcr", (desired) => desired.image),
    github: single("github", (desired) => desired.repository),
    dokploy: single("dokploy", (desired) => desired.application),
    dns: {
      id: "dns",
      plan: async (desired) =>
        succeed(
          desired.zones.flatMap((zone) =>
            diffDnsZone(zone.zone, zone.records, dnsRecords.get(zone.zone) ?? []),
          ),
        ),
      apply,
    },
  }

  return { providers, applied, failOn, dnsRecords }
}
