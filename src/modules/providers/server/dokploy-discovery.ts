import { fail, succeed, type Result } from "@/lib/result"
import type {
  DokployApplication,
  DokployEnvironment,
  DokployProject,
  DokployRemoteDomain,
  DokployTarget,
} from "@/modules/providers/@types"
import {
  DOKPLOY_APPLICATION_DOMAIN_TYPE,
  DOKPLOY_ERROR_MESSAGES,
  DOKPLOY_ORGANIZATION_SCOPE,
} from "@/modules/providers/constants/dokploy"
import type { DokployClient } from "@/modules/providers/server/dokploy-client"

export type DokployLocation = {
  project?: DokployProject
  environment?: DokployEnvironment
  applicationId?: string
}

export type DokployState = DokployLocation & {
  application?: DokployApplication
}

export async function locateTarget(
  client: DokployClient,
  target: DokployTarget,
): Promise<Result<DokployLocation>> {
  const projects = await client.listProjects()
  return projects.ok ? locateIn(projects.data, target) : projects
}

export function locateIn(
  projects: DokployProject[],
  target: DokployTarget,
): Result<DokployLocation> {
  const project = single(
    projects.filter((candidate) => candidate.name === target.project),
    "project",
    target.project,
    DOKPLOY_ORGANIZATION_SCOPE,
  )
  if (!project.ok || project.data === undefined) {
    return project.ok ? succeed({}) : project
  }
  const environment = single(
    (project.data.environments ?? []).filter((candidate) => candidate.name === target.environment),
    "environment",
    target.environment,
    target.project,
  )
  if (!environment.ok || environment.data === undefined) {
    return environment.ok ? succeed({ project: project.data }) : environment
  }
  const application = single(
    (environment.data.applications ?? []).filter(
      (candidate) => candidate.name === target.application,
    ),
    "application",
    target.application,
    `${target.project}/${target.environment}`,
  )
  if (!application.ok) {
    return application
  }
  return succeed({
    project: project.data,
    environment: environment.data,
    applicationId: application.data?.applicationId,
  })
}

export async function discoverState(
  client: DokployClient,
  target: DokployTarget,
): Promise<Result<DokployState>> {
  const location = await locateTarget(client, target)
  if (!location.ok || location.data.applicationId === undefined) {
    return location
  }
  const application = await client.getApplication(location.data.applicationId, target.application)
  return application.ok ? succeed({ ...location.data, application: application.data }) : application
}

export function applicationDomains(
  application: DokployApplication | undefined,
): DokployRemoteDomain[] {
  return (application?.domains ?? []).filter(
    (domain) =>
      domain.domainType === null ||
      domain.domainType === undefined ||
      domain.domainType === DOKPLOY_APPLICATION_DOMAIN_TYPE,
  )
}

export function domainsForHost(
  application: DokployApplication | undefined,
  host: string,
): DokployRemoteDomain[] {
  return applicationDomains(application).filter(
    (domain) => domain.host.trim().toLowerCase() === host,
  )
}

function single<TItem>(
  matches: TItem[],
  kind: string,
  name: string,
  scope: string,
): Result<TItem | undefined> {
  return matches.length > 1
    ? fail(DOKPLOY_ERROR_MESSAGES.ambiguous(kind, name, scope))
    : succeed(matches[0])
}
