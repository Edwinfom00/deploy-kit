import { canonicalize } from "@/lib/canonical-json"
import { fail, succeed, type Result } from "@/lib/result"
import { Secret, type AppSecrets } from "@/modules/credentials"
import type {
  Change,
  DokployApplication,
  DokployDesiredState,
  DokployDomain,
  DokployPayload,
  DokployTarget,
} from "@/modules/providers/@types"
import {
  DOKPLOY_CHANGE_COPY,
  DOKPLOY_DEPLOYMENT_STATUSES,
  DOKPLOY_DOCKER_SOURCE,
  DOKPLOY_ERROR_MESSAGES,
  DOKPLOY_REVISION_LENGTH,
  DOKPLOY_SECRET_DIGEST_MESSAGE,
} from "@/modules/providers/constants/dokploy"
import { createChange } from "@/modules/providers/server/create-change"
import { domainsForHost, type DokployState } from "@/modules/providers/server/dokploy-discovery"
import { parseEnv } from "@/modules/providers/server/dokploy-env"
import { formatImage, toImageReference } from "@/modules/providers/server/image-reference"

export type DokployPlanInput = {
  desired: DokployDesiredState
  state: DokployState
  token: Secret
  registryCredential: Secret | undefined
  appSecrets: AppSecrets
}

type ChangeSpec = Omit<Change, "id" | "provider" | "payload"> & { payload: DokployPayload }

export function toTarget(desired: DokployDesiredState): DokployTarget {
  return {
    url: desired.url,
    project: desired.project,
    environment: desired.environment,
    application: desired.application,
    serverId: desired.serverId,
    secretNames: desired.secretNames,
  }
}

export function planDokployChanges(input: DokployPlanInput): Result<Change[]> {
  const { desired, state } = input
  const target = toTarget(desired)
  const application = state.application
  const conflicts = findConflicts(input)
  if (conflicts.length > 0) {
    return fail(conflicts.join("\n  "))
  }
  const containers = planContainers(state, target)
  const image = planImage(input, target)
  const env = planEnv(input, target)
  const domains = desired.domains.flatMap((domain) =>
    planDomain(desired, application, domain, target),
  )
  const configChanged = image.length > 0 || env.length > 0
  const deployment =
    application === undefined || configChanged || !isLastDeploymentDone(application)
      ? [planDeployment(input, target)]
      : []
  const specs = [...containers, ...image, ...env, ...domains, ...deployment]
  return succeed(specs.map(toChange))
}

export function isDockerApplication(application: DokployApplication): boolean {
  return application.sourceType === DOKPLOY_DOCKER_SOURCE
}

function findConflicts(input: DokployPlanInput): string[] {
  const { desired, state, appSecrets } = input
  const application = state.application
  const foreignSource =
    application !== undefined &&
    !isDockerApplication(application) &&
    (application.deployments ?? []).length > 0
      ? [DOKPLOY_ERROR_MESSAGES.foreignSource(desired.application, application.sourceType ?? "")]
      : []
  const duplicateDomains = desired.domains
    .filter((domain) => domainsForHost(application, domain.host).length > 1)
    .map((domain) => DOKPLOY_ERROR_MESSAGES.duplicateDomain(domain.host, desired.application))
  const remoteEnv = parseEnv(application?.env)
  const missingSecrets = desired.secretNames
    .filter((name) => appSecrets.get(name) === undefined && !remoteEnv.has(name))
    .map(DOKPLOY_ERROR_MESSAGES.missingSecret)
  return [...foreignSource, ...duplicateDomains, ...missingSecrets]
}

function planContainers(state: DokployState, target: DokployTarget): ChangeSpec[] {
  const containers: ChangeSpec[] = []
  if (state.project === undefined) {
    containers.push(
      createSpec(`project/${target.project}`, DOKPLOY_CHANGE_COPY.createProject(target.project), {
        kind: "project",
        target,
      }),
    )
  }
  if (state.environment === undefined) {
    containers.push(
      createSpec(
        `environment/${target.project}/${target.environment}`,
        DOKPLOY_CHANGE_COPY.createEnvironment(target.project, target.environment),
        { kind: "environment", target },
      ),
    )
  }
  if (state.application === undefined) {
    containers.push(
      createSpec(
        `application/${target.application}`,
        DOKPLOY_CHANGE_COPY.createApplication(target.application),
        { kind: "application", target },
      ),
    )
  }
  return containers
}

function createSpec(resource: string, summary: string, payload: DokployPayload): ChangeSpec {
  return { action: "create", resource, summary, destructive: false, payload }
}

export function dockerSourceOf(application: DokployApplication | undefined) {
  return {
    image: application?.dockerImage ?? null,
    registryUrl: application?.registryUrl ?? null,
    username: application?.username ?? null,
  }
}

export function isImageConverged(
  application: DokployApplication,
  image: string,
  registry: { url: string; username: string; credential: Secret } | undefined,
): boolean {
  if (!isDockerApplication(application) || application.dockerImage !== image) {
    return false
  }
  return (
    registry === undefined ||
    (application.registryUrl === registry.url &&
      application.username === registry.username &&
      registry.credential.matches(application.password))
  )
}

function planImage(input: DokployPlanInput, target: DokployTarget): ChangeSpec[] {
  const { desired, state, registryCredential } = input
  const image = formatImage(desired.image)
  const registry =
    registryCredential === undefined
      ? undefined
      : {
          url: desired.image.registry,
          username: desired.image.username,
          credential: registryCredential,
        }
  const application = state.application
  if (application !== undefined && isImageConverged(application, image, registry)) {
    return []
  }
  const sameImage =
    application?.dockerImage === image && application.sourceType === DOKPLOY_DOCKER_SOURCE
  return [
    {
      action: "update",
      resource: `image/${target.application}`,
      summary: sameImage
        ? DOKPLOY_CHANGE_COPY.rotateRegistryCredentials(target.application, desired.image.registry)
        : DOKPLOY_CHANGE_COPY.setImage(target.application, image),
      destructive: false,
      payload: {
        kind: "image",
        target,
        image: toImageReference(desired.image),
        username: desired.image.username,
        authenticated: registry !== undefined,
        previous: application === undefined ? null : dockerSourceOf(application),
      },
    },
  ]
}

function planEnv(input: DokployPlanInput, target: DokployTarget): ChangeSpec[] {
  const { desired, state, appSecrets } = input
  const current = parseEnv(state.application?.env)
  const changedKeys = Object.keys(desired.env)
    .filter((key) => current.get(key) !== desired.env[key])
    .sort()
  const secrets = desired.secretNames
    .filter((name) => {
      const supplied = appSecrets.get(name)
      return supplied !== undefined && !supplied.matches(current.get(name))
    })
    .sort()
  if (changedKeys.length === 0 && secrets.length === 0) {
    return []
  }
  return [
    {
      action: "update",
      resource: `env/${target.application}`,
      summary: DOKPLOY_CHANGE_COPY.setEnv(target.application, [...changedKeys, ...secrets]),
      destructive: false,
      payload: {
        kind: "env",
        target,
        values: Object.fromEntries(changedKeys.map((key) => [key, desired.env[key] ?? ""])),
        secrets,
        previous: Object.fromEntries(changedKeys.map((key) => [key, current.get(key) ?? null])),
      },
    },
  ]
}

function planDomain(
  desired: DokployDesiredState,
  application: DokployApplication | undefined,
  domain: DokployDomain,
  target: DokployTarget,
): ChangeSpec[] {
  const [remote] = domainsForHost(application, domain.host)
  const routing: ChangeSpec[] = []
  if (remote === undefined) {
    routing.push({
      action: "create",
      resource: `domain/${domain.host}`,
      summary: DOKPLOY_CHANGE_COPY.createDomain(domain.host, desired.port),
      destructive: false,
      payload: { kind: "domain", target, host: domain.host, port: desired.port, previous: null },
    })
  } else if (remote.port !== desired.port) {
    routing.push({
      action: "update",
      resource: `domain/${domain.host}`,
      summary: DOKPLOY_CHANGE_COPY.updateDomain(domain.host, desired.port),
      destructive: false,
      payload: {
        kind: "domain",
        target,
        host: domain.host,
        port: desired.port,
        previous: { port: remote.port ?? null },
      },
    })
  }
  const remoteHttps = remote?.https ?? false
  if (desired.https && !remoteHttps) {
    routing.push({
      action: "update",
      resource: `https/${domain.host}`,
      summary: DOKPLOY_CHANGE_COPY.enableHttps(domain.host),
      destructive: false,
      stage: "finalize",
      payload: {
        kind: "https",
        target,
        host: domain.host,
        enabled: true,
        zone: domain.zone,
        record: domain.record,
      },
    })
  }
  if (!desired.https && remoteHttps) {
    routing.push({
      action: "update",
      resource: `https/${domain.host}`,
      summary: DOKPLOY_CHANGE_COPY.disableHttps(domain.host),
      destructive: true,
      payload: {
        kind: "https",
        target,
        host: domain.host,
        enabled: false,
        zone: null,
        record: null,
      },
    })
  }
  return routing
}

function isLastDeploymentDone(application: DokployApplication): boolean {
  return (
    latestDeployment(application.deployments ?? [])?.status === DOKPLOY_DEPLOYMENT_STATUSES.done
  )
}

export function latestDeployment<TDeployment extends { createdAt: string }>(
  deployments: TDeployment[],
): TDeployment | undefined {
  return [...deployments].sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0]
}

function planDeployment(input: DokployPlanInput, target: DokployTarget): ChangeSpec {
  const { desired, registryCredential } = input
  return {
    action: "create",
    resource: `deployment/${target.application}`,
    summary: DOKPLOY_CHANGE_COPY.deploy(target.application, formatImage(desired.image)),
    destructive: false,
    payload: {
      kind: "deployment",
      target,
      image: toImageReference(desired.image),
      username: desired.image.username,
      authenticated: registryCredential !== undefined,
      revision: computeRevision(input),
    },
  }
}

function computeRevision(input: DokployPlanInput): string {
  const { desired, state, token, appSecrets } = input
  const remoteEnv = parseEnv(state.application?.env)
  const secretDigests = Object.fromEntries(
    desired.secretNames.map((name) => {
      const secret = appSecrets.get(name) ?? new Secret(remoteEnv.get(name) ?? "")
      return [name, secret.hmac(DOKPLOY_SECRET_DIGEST_MESSAGE)]
    }),
  )
  const revisionSource = canonicalize({
    image: formatImage(desired.image),
    port: desired.port,
    https: desired.https,
    env: desired.env,
    secrets: secretDigests,
    domains: desired.domains.map((domain) => domain.host).sort(),
  })
  return token.hmac(JSON.stringify(revisionSource)).slice(0, DOKPLOY_REVISION_LENGTH)
}

function toChange(spec: ChangeSpec): Change {
  return createChange({ ...spec, provider: "dokploy", payload: spec.payload })
}
