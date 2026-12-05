import { fail, succeed, type Result } from "@/lib/result"
import { Secret } from "@/modules/credentials"
import type {
  DnsLookup,
  DokployApplication,
  DokployChange,
  DokployDeployment,
  DokployPolicy,
  DokployRemoteDomain,
  ImageRegistry,
  ProviderContext,
  Sleep,
} from "@/modules/providers/@types"
import {
  DOKPLOY_CERTIFICATES,
  DOKPLOY_DEPLOYMENT_STATUSES,
  DOKPLOY_DEPLOYMENT_TITLE_PREFIX,
  DOKPLOY_DESCRIPTION,
  DOKPLOY_ERROR_MESSAGES,
  DOKPLOY_PROGRESS_COPY,
  DOKPLOY_ROOT_PATH,
} from "@/modules/providers/constants/dokploy"
import { checkPropagation } from "@/modules/providers/server/dns-propagation"
import type { DokployClient } from "@/modules/providers/server/dokploy-client"
import {
  domainsForHost,
  locateTarget,
  type DokployLocation,
} from "@/modules/providers/server/dokploy-discovery"
import { mergeEnv, parseEnv } from "@/modules/providers/server/dokploy-env"
import {
  dockerSourceOf,
  isDockerApplication,
  isImageConverged,
  latestDeployment,
} from "@/modules/providers/server/dokploy-plan"
import { normalizeRecord } from "@/modules/providers/server/hostinger-zone"
import { formatImage } from "@/modules/providers/server/image-reference"

export type DokploySession = {
  client: DokployClient
  context: ProviderContext
  policy: DokployPolicy
  sleep: Sleep
  registry: ImageRegistry
  lookup: DnsLookup
  registryCredential: Secret | undefined
  redact(text: string): string
}

type ChangeOf<TKind extends DokployChange["payload"]["kind"]> = DokployChange & {
  payload: Extract<DokployChange["payload"], { kind: TKind }>
}

export async function applyDokployChange(
  session: DokploySession,
  change: DokployChange,
): Promise<Result> {
  const { payload } = change
  switch (payload.kind) {
    case "project":
      return applyProject(session, { ...change, payload })
    case "environment":
      return applyEnvironment(session, { ...change, payload })
    case "application":
      return applyApplication(session, { ...change, payload })
    case "image":
      return applyImage(session, { ...change, payload })
    case "env":
      return applyEnv(session, { ...change, payload })
    case "domain":
      return applyDomain(session, { ...change, payload })
    case "https":
      return applyHttps(session, { ...change, payload })
    case "deployment":
      return applyDeployment(session, { ...change, payload })
  }
}

async function verify(
  session: DokploySession,
  changeId: string,
  check: () => Promise<Result<boolean>>,
): Promise<Result> {
  const { attempts, intervalMs } = session.policy.verify
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const checked = await check()
    if (!checked.ok) {
      return checked
    }
    if (checked.data) {
      return succeed()
    }
    if (attempt < attempts) {
      await session.sleep(intervalMs)
    }
  }
  return fail(DOKPLOY_ERROR_MESSAGES.notVerified(changeId, attempts))
}

async function locate(
  session: DokploySession,
  change: DokployChange,
): Promise<Result<DokployLocation>> {
  return locateTarget(session.client, change.payload.target)
}

async function applyProject(session: DokploySession, change: ChangeOf<"project">): Promise<Result> {
  const location = await locate(session, change)
  if (!location.ok || location.data.project !== undefined) {
    return location.ok ? succeed() : location
  }
  const created = await session.client.createProject(
    change.payload.target.project,
    DOKPLOY_DESCRIPTION,
  )
  if (!created.ok) {
    return created
  }
  return verify(session, change.id, async () => {
    const located = await locate(session, change)
    return located.ok ? succeed(located.data.project !== undefined) : located
  })
}

async function applyEnvironment(
  session: DokploySession,
  change: ChangeOf<"environment">,
): Promise<Result> {
  const { target } = change.payload
  const location = await locate(session, change)
  if (!location.ok || location.data.environment !== undefined) {
    return location.ok ? succeed() : location
  }
  if (location.data.project === undefined) {
    return fail(DOKPLOY_ERROR_MESSAGES.missingParent(change.id, "project", target.project))
  }
  const created = await session.client.createEnvironment(
    location.data.project.projectId,
    target.environment,
    DOKPLOY_DESCRIPTION,
  )
  if (!created.ok) {
    return created
  }
  return verify(session, change.id, async () => {
    const located = await locate(session, change)
    return located.ok ? succeed(located.data.environment !== undefined) : located
  })
}

async function applyApplication(
  session: DokploySession,
  change: ChangeOf<"application">,
): Promise<Result> {
  const { target } = change.payload
  const location = await locate(session, change)
  if (!location.ok || location.data.applicationId !== undefined) {
    return location.ok ? succeed() : location
  }
  if (location.data.environment === undefined) {
    return fail(DOKPLOY_ERROR_MESSAGES.missingParent(change.id, "environment", target.environment))
  }
  const created = await session.client.createApplication({
    name: target.application,
    environmentId: location.data.environment.environmentId,
    serverId: target.serverId,
    description: DOKPLOY_DESCRIPTION,
  })
  if (!created.ok) {
    return created
  }
  return verify(session, change.id, async () => {
    const located = await locate(session, change)
    return located.ok ? succeed(located.data.applicationId !== undefined) : located
  })
}

async function loadApplication(
  session: DokploySession,
  change: DokployChange,
): Promise<Result<DokployApplication>> {
  const { target } = change.payload
  const location = await locate(session, change)
  if (!location.ok) {
    return location
  }
  if (location.data.applicationId === undefined) {
    return fail(DOKPLOY_ERROR_MESSAGES.missingParent(change.id, "application", target.application))
  }
  return session.client.getApplication(location.data.applicationId, target.application)
}

async function checkApplication(
  session: DokploySession,
  change: DokployChange,
  predicate: (application: DokployApplication) => boolean,
): Promise<Result<boolean>> {
  const application = await loadApplication(session, change)
  return application.ok ? succeed(predicate(application.data)) : application
}

function requireRegistryCredential(
  session: DokploySession,
  change: DokployChange,
  authenticated: boolean,
): Result<Secret | undefined> {
  if (!authenticated) {
    return succeed(undefined)
  }
  return session.registryCredential === undefined
    ? fail(DOKPLOY_ERROR_MESSAGES.missingRegistryCredential(change.id))
    : succeed(session.registryCredential)
}

async function applyImage(session: DokploySession, change: ChangeOf<"image">): Promise<Result> {
  const { payload } = change
  const credential = requireRegistryCredential(session, change, payload.authenticated)
  if (!credential.ok) {
    return credential
  }
  const loaded = await loadApplication(session, change)
  if (!loaded.ok) {
    return loaded
  }
  const application = loaded.data
  const image = formatImage(payload.image)
  const registry =
    credential.data === undefined
      ? undefined
      : { url: payload.image.registry, username: payload.username, credential: credential.data }
  const converged = (candidate: DokployApplication) => isImageConverged(candidate, image, registry)
  if (converged(application)) {
    return succeed()
  }
  const current = dockerSourceOf(application)
  const approved = payload.previous ?? { image: null, registryUrl: null, username: null }
  const desiredSource = {
    image,
    registryUrl: registry?.url ?? current.registryUrl,
    username: registry?.username ?? current.username,
  }
  if (!sameDockerSource(current, approved) && !sameDockerSource(current, desiredSource)) {
    return fail(DOKPLOY_ERROR_MESSAGES.drifted(change.id))
  }
  const saved = await session.client.saveDockerProvider(
    {
      applicationId: application.applicationId,
      dockerImage: image,
      registryUrl: desiredSource.registryUrl,
      username: desiredSource.username,
      password: registry?.credential ?? toSecret(application.password),
    },
    payload.target.application,
  )
  if (!saved.ok) {
    return saved
  }
  return verify(session, change.id, () => checkApplication(session, change, converged))
}

function sameDockerSource(
  left: ReturnType<typeof dockerSourceOf>,
  right: ReturnType<typeof dockerSourceOf>,
): boolean {
  return (
    left.image === right.image &&
    left.registryUrl === right.registryUrl &&
    left.username === right.username
  )
}

function toSecret(value: string | null | undefined): Secret | null {
  return value === null || value === undefined || value === "" ? null : new Secret(value)
}

async function applyEnv(session: DokploySession, change: ChangeOf<"env">): Promise<Result> {
  const { payload } = change
  const secrets = new Map<string, Secret>()
  for (const name of payload.secrets) {
    const secret = session.context.appSecrets.get(name)
    if (secret === undefined) {
      return fail(DOKPLOY_ERROR_MESSAGES.missingSecret(name))
    }
    secrets.set(name, secret)
  }
  const loaded = await loadApplication(session, change)
  if (!loaded.ok) {
    return loaded
  }
  const application = loaded.data
  const current = parseEnv(application.env)
  const drifted = Object.entries(payload.values).some(([key, value]) => {
    const remote = current.get(key) ?? null
    return remote !== value && remote !== (payload.previous[key] ?? null)
  })
  if (drifted) {
    return fail(DOKPLOY_ERROR_MESSAGES.drifted(change.id))
  }
  const converged = (candidate: DokployApplication) => {
    const env = parseEnv(candidate.env)
    return (
      Object.entries(payload.values).every(([key, value]) => env.get(key) === value) &&
      [...secrets].every(([name, secret]) => secret.matches(env.get(name)))
    )
  }
  if (converged(application)) {
    return succeed()
  }
  const saved = await session.client.saveEnvironment(
    {
      applicationId: application.applicationId,
      env: mergedEnv(application.env, payload.values, secrets),
      buildArgs: application.buildArgs ?? null,
      buildSecrets: application.buildSecrets ?? null,
      createEnvFile: application.createEnvFile ?? true,
    },
    payload.target.application,
  )
  if (!saved.ok) {
    return saved
  }
  return verify(session, change.id, () => checkApplication(session, change, converged))
}

function mergedEnv(
  remote: string | null | undefined,
  values: Record<string, string>,
  secrets: ReadonlyMap<string, Secret>,
): Secret {
  const updates = new Map(Object.entries(values))
  for (const [name, secret] of secrets) {
    updates.set(name, secret.reveal())
  }
  return new Secret(mergeEnv(remote, updates))
}

function findDomain(
  application: DokployApplication,
  host: string,
  name: string,
): Result<DokployRemoteDomain | undefined> {
  const matches = domainsForHost(application, host)
  return matches.length > 1
    ? fail(DOKPLOY_ERROR_MESSAGES.duplicateDomain(host, name))
    : succeed(matches[0])
}

async function applyDomain(session: DokploySession, change: ChangeOf<"domain">): Promise<Result> {
  const { payload } = change
  const loaded = await loadApplication(session, change)
  if (!loaded.ok) {
    return loaded
  }
  const domain = findDomain(loaded.data, payload.host, payload.target.application)
  if (!domain.ok) {
    return domain
  }
  const remote = domain.data
  if (remote?.port === payload.port) {
    return succeed()
  }
  const routed = (candidate: DokployApplication) =>
    domainsForHost(candidate, payload.host).some((entry) => entry.port === payload.port)
  if (remote === undefined) {
    if (payload.previous !== null) {
      return fail(DOKPLOY_ERROR_MESSAGES.drifted(change.id))
    }
    const created = await session.client.createDomain(loaded.data.applicationId, {
      host: payload.host,
      path: DOKPLOY_ROOT_PATH,
      port: payload.port,
      https: false,
      certificateType: DOKPLOY_CERTIFICATES.none,
    })
    return created.ok
      ? verify(session, change.id, () => checkApplication(session, change, routed))
      : created
  }
  if (payload.previous === null || (remote.port ?? null) !== payload.previous.port) {
    return fail(DOKPLOY_ERROR_MESSAGES.drifted(change.id))
  }
  const updated = await session.client.updateDomain(remote.domainId, {
    host: remote.host,
    path: remote.path ?? DOKPLOY_ROOT_PATH,
    port: payload.port,
    https: remote.https,
    certificateType: remote.certificateType ?? DOKPLOY_CERTIFICATES.none,
  })
  return updated.ok
    ? verify(session, change.id, () => checkApplication(session, change, routed))
    : updated
}

async function applyHttps(session: DokploySession, change: ChangeOf<"https">): Promise<Result> {
  const { payload } = change
  const loaded = await loadApplication(session, change)
  if (!loaded.ok) {
    return loaded
  }
  const domain = findDomain(loaded.data, payload.host, payload.target.application)
  if (!domain.ok) {
    return domain
  }
  const remote = domain.data
  if (remote === undefined) {
    return fail(DOKPLOY_ERROR_MESSAGES.missingParent(change.id, "domain", payload.host))
  }
  if (remote.https === payload.enabled) {
    return succeed()
  }
  if (payload.enabled) {
    const ready = await confirmDnsReady(session, payload.host, payload.zone, payload.record)
    if (!ready.ok) {
      return ready
    }
  }
  const updated = await session.client.updateDomain(remote.domainId, {
    host: remote.host,
    path: remote.path ?? DOKPLOY_ROOT_PATH,
    port: remote.port ?? null,
    https: payload.enabled,
    certificateType: payload.enabled ? DOKPLOY_CERTIFICATES.letsEncrypt : DOKPLOY_CERTIFICATES.none,
  })
  if (!updated.ok) {
    return updated
  }
  return verify(session, change.id, () =>
    checkApplication(session, change, (candidate) =>
      domainsForHost(candidate, payload.host).some((entry) => entry.https === payload.enabled),
    ),
  )
}

async function confirmDnsReady(
  session: DokploySession,
  host: string,
  zone: string | null,
  record: ChangeOf<"https">["payload"]["record"],
): Promise<Result> {
  if (zone === null || record === null) {
    return fail(DOKPLOY_ERROR_MESSAGES.dnsNotReady(host, DOKPLOY_ERROR_MESSAGES.noMessage))
  }
  const report = await checkPropagation(
    { lookup: session.lookup, sleep: session.sleep, policy: session.policy.dnsReadiness },
    zone,
    normalizeRecord(record),
  )
  if (!report.ok) {
    return fail(DOKPLOY_ERROR_MESSAGES.dnsNotReady(host, report.message))
  }
  session.context.output?.info(DOKPLOY_PROGRESS_COPY.dnsReady(host))
  return succeed()
}

async function applyDeployment(
  session: DokploySession,
  change: ChangeOf<"deployment">,
): Promise<Result> {
  const { payload } = change
  const name = payload.target.application
  const image = formatImage(payload.image)
  const credential = requireRegistryCredential(session, change, payload.authenticated)
  if (!credential.ok) {
    return credential
  }
  const loaded = await loadApplication(session, change)
  if (!loaded.ok) {
    return loaded
  }
  const application = loaded.data
  if (!isDockerApplication(application) || application.dockerImage !== image) {
    return fail(DOKPLOY_ERROR_MESSAGES.notConfigured(name, image))
  }
  const title = `${DOKPLOY_DEPLOYMENT_TITLE_PREFIX}${payload.revision}`
  const deployments = await session.client.listDeployments(application.applicationId, name)
  if (!deployments.ok) {
    return deployments
  }
  const latest = latestDeployment(deployments.data)
  if (latest?.title === title && latest.status === DOKPLOY_DEPLOYMENT_STATUSES.done) {
    session.context.output?.info(DOKPLOY_PROGRESS_COPY.alreadyDeployed(name, latest.deploymentId))
    return succeed()
  }
  if (latest?.title === title && isInProgress(latest)) {
    session.context.output?.info(
      DOKPLOY_PROGRESS_COPY.deploymentTracking(name, latest.deploymentId),
    )
    return trackDeployment(session, application.applicationId, name, title, new Set())
  }
  const available = await session.registry.imageExists(
    payload.image,
    credential.data === undefined
      ? undefined
      : { username: payload.username, password: credential.data },
    session.context.signal,
  )
  if (!available.ok) {
    return available
  }
  if (!available.data) {
    return fail(DOKPLOY_ERROR_MESSAGES.imageMissing(image))
  }
  const known = new Set(deployments.data.map((deployment) => deployment.deploymentId))
  const triggered = await session.client.deployApplication(application.applicationId, name, title)
  if (!triggered.ok) {
    return triggered
  }
  return trackDeployment(session, application.applicationId, name, title, known)
}

function isInProgress(deployment: DokployDeployment): boolean {
  return (
    deployment.status === null ||
    deployment.status === undefined ||
    deployment.status === DOKPLOY_DEPLOYMENT_STATUSES.running
  )
}

async function trackDeployment(
  session: DokploySession,
  applicationId: string,
  name: string,
  title: string,
  previous: ReadonlySet<string>,
): Promise<Result> {
  const { attempts, intervalMs } = session.policy.deployment
  let tracked: DokployDeployment | undefined
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const deployments = await session.client.listDeployments(applicationId, name)
    if (!deployments.ok) {
      return deployments
    }
    const current = latestDeployment(
      deployments.data.filter(
        (deployment) => deployment.title === title && !previous.has(deployment.deploymentId),
      ),
    )
    if (current !== undefined && tracked === undefined) {
      session.context.output?.info(
        DOKPLOY_PROGRESS_COPY.deploymentQueued(name, current.deploymentId),
      )
    }
    tracked = current ?? tracked
    if (current?.status === DOKPLOY_DEPLOYMENT_STATUSES.done) {
      session.context.output?.info(DOKPLOY_PROGRESS_COPY.deploymentDone(name, current.deploymentId))
      return succeed()
    }
    if (current !== undefined && !isInProgress(current)) {
      return fail(
        DOKPLOY_ERROR_MESSAGES.deploymentFailed(
          name,
          current.deploymentId,
          current.status ?? "",
          session.redact(current.errorMessage ?? DOKPLOY_ERROR_MESSAGES.noMessage),
        ),
      )
    }
    if (attempt < attempts) {
      await session.sleep(intervalMs)
    }
  }
  return tracked === undefined
    ? fail(DOKPLOY_ERROR_MESSAGES.deploymentNotStarted(name, attempts))
    : fail(DOKPLOY_ERROR_MESSAGES.deploymentTimeout(name, tracked.deploymentId, attempts))
}
