import { isIP } from "node:net"
import type { DeployKitConfig, SelectedEnvironment } from "@/modules/config"
import {
  toRecordName,
  type DesiredState,
  type DnsRecordType,
  type DnsZoneDesiredState,
} from "@/modules/providers"
import { DEPLOY_WORKFLOW_SECRETS } from "@/modules/deployment/constants"

const IP_VERSION_RECORD_TYPES: Record<number, DnsRecordType> = { 4: "A", 6: "AAAA" }

export function buildDesiredState(
  config: DeployKitConfig,
  selected: SelectedEnvironment,
): DesiredState {
  const { name, environment } = selected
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
      application: `${config.project}-${name}`,
      image: config.registry.image,
      port: environment.app.port,
      env: environment.app.env,
      secretNames: environment.app.secrets,
      domains: environment.domains.map((domain) => domain.host),
    },
    dns: { zones: groupRecordsByZone(selected, config.dns.ttl) },
  }
}

function groupRecordsByZone(selected: SelectedEnvironment, ttl: number): DnsZoneDesiredState[] {
  const zones = new Map<string, DnsZoneDesiredState>()
  for (const domain of selected.environment.domains) {
    const zone = zones.get(domain.zone) ?? { zone: domain.zone, records: [] }
    zone.records.push({
      type: IP_VERSION_RECORD_TYPES[isIP(domain.target)] ?? "CNAME",
      name: toRecordName(domain.zone, domain.host),
      value: domain.target,
      ttl,
    })
    zones.set(domain.zone, zone)
  }
  return [...zones.values()]
}
