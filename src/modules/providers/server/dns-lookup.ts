import { Resolver } from "node:dns/promises"
import type { DnsLookup, DnsLookupType } from "@/modules/providers/@types"
import {
  DNS_EMPTY_ANSWER_CODES,
  DNS_LOOKUP_TIMEOUT_MS,
  DNS_LOOKUP_TRIES,
} from "@/modules/providers/constants/hostinger"

export function createNodeDnsLookup(): DnsLookup {
  return {
    async query(name, type, servers) {
      const resolver = new Resolver({ timeout: DNS_LOOKUP_TIMEOUT_MS, tries: DNS_LOOKUP_TRIES })
      if (servers !== undefined) {
        resolver.setServers([...servers])
      }
      try {
        return await resolveByType(resolver, name, type)
      } catch (error) {
        if (isEmptyAnswer(error)) {
          return []
        }
        throw error
      }
    },
  }
}

async function resolveByType(
  resolver: Resolver,
  name: string,
  type: DnsLookupType,
): Promise<string[]> {
  switch (type) {
    case "A":
      return resolver.resolve4(name)
    case "AAAA":
      return resolver.resolve6(name)
    case "CNAME":
      return resolver.resolveCname(name)
    case "NS":
      return resolver.resolveNs(name)
    case "TXT":
      return (await resolver.resolveTxt(name)).map((chunks) => chunks.join(""))
  }
}

function isEmptyAnswer(error: unknown): boolean {
  const code = error instanceof Error && "code" in error ? error.code : undefined
  return DNS_EMPTY_ANSWER_CODES.some((empty) => empty === code)
}
