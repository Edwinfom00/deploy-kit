import {
  HOSTINGER_API_BASE_URL,
  type DnsLookup,
  type HostingerRecordSet,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
} from "@/modules/providers"

export const HOSTINGER_TOKEN = "hst_test_token_5f2c9a"

const ZONE_PATH = /^\/api\/dns\/v1\/zones\/([^/]+)(\/validate)?$/

type ScriptedReply = {
  method: HttpRequest["method"]
  reply: HttpResponse | Error
}

type UpdateBody = {
  overwrite: boolean
  zone: { name: string; type: string; ttl: number; records: { content: string }[] }[]
}

type DeleteBody = { filters: { name: string; type: string }[] }

export type FakeHostinger = {
  transport: HttpTransport
  zones: Map<string, HostingerRecordSet[]>
  requests: HttpRequest[]
  script(method: HttpRequest["method"], ...replies: (HttpResponse | Error)[]): void
  ignoreMutations: boolean
  mutations(): HttpRequest[]
}

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return { status, body, headers }
}

export function recordSet(
  name: string,
  type: string,
  contents: string[],
  ttl = 3600,
  disabled = false,
): HostingerRecordSet {
  return {
    name,
    type,
    ttl,
    records: contents.map((content) => ({ content, is_disabled: disabled })),
  }
}

export function createFakeHostinger(): FakeHostinger {
  const zones = new Map<string, HostingerRecordSet[]>()
  const requests: HttpRequest[] = []
  const scripted: ScriptedReply[] = []
  const fake: FakeHostinger = {
    zones,
    requests,
    ignoreMutations: false,
    script: (method, ...replies) => scripted.push(...replies.map((reply) => ({ method, reply }))),
    mutations: () =>
      requests.filter((request) => request.method === "PUT" || request.method === "DELETE"),
    transport: async (request) => {
      requests.push(request)
      if (!request.url.startsWith(HOSTINGER_API_BASE_URL)) {
        throw new Error(`unexpected host in ${request.url}`)
      }
      const path = request.url.slice(HOSTINGER_API_BASE_URL.length)
      if (path.includes("/reset")) {
        throw new Error("resetting a DNS zone is forbidden")
      }
      const scriptedIndex = scripted.findIndex((entry) => entry.method === request.method)
      if (scriptedIndex >= 0) {
        const [entry] = scripted.splice(scriptedIndex, 1)
        if (entry?.reply instanceof Error) {
          throw entry.reply
        }
        if (entry) {
          return entry.reply
        }
      }
      if (request.headers.Authorization !== `Bearer ${HOSTINGER_TOKEN}`) {
        return reply(401, { message: "Unauthenticated.", correlation_id: "corr-401" })
      }
      const match = ZONE_PATH.exec(path)
      const zone = decodeURIComponent(match?.[1] ?? "")
      const sets = zones.get(zone)
      if (!match || !sets) {
        return reply(404, { message: "Not found", correlation_id: "corr-404" })
      }
      if (match[2]) {
        return request.method === "POST" ? reply(200, { message: "Request accepted" }) : reply(405)
      }
      switch (request.method) {
        case "GET":
          return reply(200, structuredClone(sets))
        case "PUT":
          if (!fake.ignoreMutations) {
            zones.set(zone, applyUpdate(sets, JSON.parse(request.body ?? "{}") as UpdateBody))
          }
          return reply(200, { message: "Request accepted" })
        case "DELETE":
          if (!fake.ignoreMutations) {
            zones.set(zone, applyDelete(sets, JSON.parse(request.body ?? "{}") as DeleteBody))
          }
          return reply(200, { message: "Request accepted" })
        default:
          return reply(405)
      }
    },
  }
  return fake
}

function applyUpdate(sets: HostingerRecordSet[], body: UpdateBody): HostingerRecordSet[] {
  let next = structuredClone(sets)
  for (const incoming of body.zone) {
    const matches = (set: HostingerRecordSet) =>
      set.name === incoming.name && set.type === incoming.type
    const records = incoming.records.map((record) => ({
      content: record.content,
      is_disabled: false,
    }))
    const existing = next.find(matches)
    if (body.overwrite || !existing) {
      next = [
        ...next.filter((set) => !matches(set)),
        { name: incoming.name, type: incoming.type, ttl: incoming.ttl, records },
      ]
      continue
    }
    existing.ttl = incoming.ttl
    existing.records.push(...records)
  }
  return next
}

function applyDelete(sets: HostingerRecordSet[], body: DeleteBody): HostingerRecordSet[] {
  return sets.filter(
    (set) => !body.filters.some((filter) => filter.name === set.name && filter.type === set.type),
  )
}

export const AUTHORITATIVE_NAMESERVERS = ["ns1.dns-parking.com", "ns2.dns-parking.com"]

export type FakeDnsLookup = DnsLookup & {
  queries: { name: string; type: string; servers?: readonly string[] }[]
  authoritativeAnswer?: string[]
  publicAnswer?: string[]
  nameserverFailure?: Error
}

export function createFakeDnsLookup(hostinger: FakeHostinger): FakeDnsLookup {
  const lookup: FakeDnsLookup = {
    queries: [],
    async query(name, type, servers) {
      lookup.queries.push({ name, type, servers })
      if (type === "NS") {
        if (lookup.nameserverFailure) {
          throw lookup.nameserverFailure
        }
        return hostinger.zones.has(name) ? AUTHORITATIVE_NAMESERVERS : []
      }
      if (servers === undefined) {
        return AUTHORITATIVE_NAMESERVERS.includes(name) ? ["162.159.24.201"] : []
      }
      const isPublic = servers.some((server) => server.startsWith("8.8") || server.startsWith("1."))
      const override = isPublic ? lookup.publicAnswer : lookup.authoritativeAnswer
      return override ?? servedValues(hostinger, name, type)
    },
  }
  return lookup
}

function servedValues(hostinger: FakeHostinger, fqdn: string, type: string): string[] {
  for (const [zone, sets] of hostinger.zones) {
    if (fqdn !== zone && !fqdn.endsWith(`.${zone}`)) {
      continue
    }
    const name = fqdn === zone ? "@" : fqdn.slice(0, -(zone.length + 1))
    return sets
      .filter((set) => set.name === name && set.type === type)
      .flatMap((set) => set.records.filter((record) => !record.is_disabled))
      .map((record) => record.content.replace(/\.$/, ""))
  }
  return []
}
