import { isIP } from "node:net"
import type { DeployKitConfig, DomainConfig, SelectedEnvironment } from "@/modules/config"
import {
  toRecordName,
  type DesiredState,
  type DnsRecord,
  type DnsRecordType,
  type DnsZoneDesiredState,
  type DokployImage,
} from "@/modules/providers"
import { DEPLOY_WORKFLOW_SECRETS, IMAGE_PATH_SEPARATOR } from "@/modules/deployment/constants"

const IP_VERSION_RECORD_TYPES: Record<number, DnsRecordType> = { 4: "A", 6: "AAAA" }

export function buildDesiredState(
  config: DeployKitConfig,
  selected: SelectedEnvironment,
): DesiredState {
  const { name, environment } = selected
  const ttl = config.dns.ttl
  return {
    ghcr: { image: config.registry.image },
    github: {
      repository: config.repository,
      branch: environment.branch ?? config.github.branch,
      workflowPath: config.github.workflow,
      image: config.registry.image,
      actionsSecrets: [...DEPLOY_WORKFLOW_SECRETS],
    },
    dokploy: {
      url: config.dokploy.url,
      project: config.dokploy.project ?? config.project,
      environment: name,
      application: `${config.project}-${name}`,
      serverId: config.dokploy.serverId ?? null,
      image: toDokployImage(config.registry.image, environment.app.tag),
      port: environment.app.port,
      https: environment.app.https,
      env: environment.app.env,
      secretNames: environment.app.secrets,
      domains: environment.domains.map((domain) => ({
        host: domain.host,
        zone: domain.zone,
        record: toDnsRecord(domain, ttl),
      })),
    },
    dns: { zones: groupRecordsByZone(selected.environment.domains, ttl) },
  }
}

function toDokployImage(image: string, tag: string): DokployImage {
  const [registry = "", ...path] = image.split(IMAGE_PATH_SEPARATOR)
  return {
    registry,
    repository: path.join(IMAGE_PATH_SEPARATOR),
    tag,
    username: path[0] ?? "",
  }
}

function toDnsRecord(domain: DomainConfig, ttl: number): DnsRecord {
  return {
    type: IP_VERSION_RECORD_TYPES[isIP(domain.target)] ?? "CNAME",
    name: toRecordName(domain.zone, domain.host),
    value: domain.target,
    ttl,
  }
}

function groupRecordsByZone(domains: DomainConfig[], ttl: number): DnsZoneDesiredState[] {
  const zones = new Map<string, DnsZoneDesiredState>()
  for (const domain of domains) {
    const zone = zones.get(domain.zone) ?? { zone: domain.zone, records: [] }
    zone.records.push(toDnsRecord(domain, ttl))
    zones.set(domain.zone, zone)
  }
  return [...zones.values()]
}
