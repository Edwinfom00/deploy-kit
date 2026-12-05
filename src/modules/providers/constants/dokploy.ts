export const DOKPLOY_CREDENTIAL_KEY = "dokploy"
export const REGISTRY_CREDENTIAL_KEY = "ghcr"
export const DOKPLOY_API_PREFIX = "/api/"
export const DOKPLOY_API_KEY_HEADER = "x-api-key"
export const DOKPLOY_USER_AGENT = "deploy-kit"
export const DOKPLOY_DESCRIPTION = "Managed by deploy-kit"
export const DOKPLOY_ORGANIZATION_SCOPE = "the Dokploy organization"
export const DOKPLOY_DOCKER_SOURCE = "docker"
export const DOKPLOY_APPLICATION_DOMAIN_TYPE = "application"
export const DOKPLOY_ROOT_PATH = "/"
export const DOKPLOY_DEPLOYMENT_TITLE_PREFIX = "deploy-kit "
export const DOKPLOY_REVISION_LENGTH = 16
export const DOKPLOY_SECRET_DIGEST_MESSAGE = "deploy-kit:secret"

export const DOCKER_TAG_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/
export const IMAGE_REPOSITORY_PATTERN = /^[a-z0-9._-]+(\/[a-z0-9._-]+)+$/
export const ENV_VARIABLE_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
export const ENV_ASSIGNMENT_PATTERN = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=(.*)$/
export const ENV_NEEDS_QUOTES_PATTERN = /[\n\r#'"`]/
export const ENV_INLINE_COMMENT_PATTERN = /\s#/
export const REVISION_PATTERN = /^[a-f0-9]+$/
export const PORT_RANGE = { min: 1, max: 65_535 } as const

export const DOKPLOY_CERTIFICATES = {
  letsEncrypt: "letsencrypt",
  none: "none",
} as const

export const DOKPLOY_DEPLOYMENT_STATUSES = {
  running: "running",
  done: "done",
  error: "error",
  cancelled: "cancelled",
} as const

export const DOKPLOY_PROCEDURES = {
  listProjects: "project.all",
  createProject: "project.create",
  createEnvironment: "environment.create",
  getApplication: "application.one",
  createApplication: "application.create",
  saveDockerProvider: "application.saveDockerProvider",
  saveEnvironment: "application.saveEnvironment",
  deployApplication: "application.deploy",
  createDomain: "domain.create",
  updateDomain: "domain.update",
  listDeployments: "deployment.all",
} as const

export const DEFAULT_DOKPLOY_POLICY = {
  retry: { maxAttempts: 4, baseDelayMs: 1_000, maxDelayMs: 30_000 },
  verify: { attempts: 5, intervalMs: 2_000 },
  deployment: { attempts: 120, intervalMs: 5_000 },
  dnsReadiness: {
    authoritative: { attempts: 10, intervalMs: 6_000 },
    publicResolvers: { attempts: 3, intervalMs: 5_000 },
  },
}

export const OCI_MANIFEST_MEDIA_TYPES = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.docker.distribution.manifest.v2+json",
] as const

export const OCI_AUTHENTICATE_HEADER = "www-authenticate"
export const OCI_SECURE_PROTOCOL = "https:"
export const OCI_BEARER_CHALLENGE = /^Bearer\s+(.+)$/i
export const OCI_CHALLENGE_PARAMETER = /([a-zA-Z]+)="([^"]*)"/g
export const DOCKER_IMAGE_TAG_SEPARATOR = ":"

export const DOKPLOY_OPERATION_COPY = {
  listProjects: "listing projects",
  createProject: (project: string) => `creating the ${project} project`,
  createEnvironment: (environment: string) => `creating the ${environment} environment`,
  getApplication: (application: string) => `reading the ${application} application`,
  createApplication: (application: string) => `creating the ${application} application`,
  saveDockerProvider: (application: string) => `configuring the image of ${application}`,
  saveEnvironment: (application: string) => `saving the environment of ${application}`,
  deployApplication: (application: string) => `deploying ${application}`,
  createDomain: (host: string) => `creating the ${host} domain`,
  updateDomain: (host: string) => `updating the ${host} domain`,
  listDeployments: (application: string) => `listing the deployments of ${application}`,
  checkImage: (image: string) => `checking that ${image} exists`,
} as const

export const DOKPLOY_CHANGE_COPY = {
  createProject: (project: string) => `Create project ${project}`,
  createEnvironment: (project: string, environment: string) =>
    `Create environment ${environment} in ${project}`,
  createApplication: (application: string) => `Create application ${application}`,
  setImage: (application: string, image: string) => `Run ${image} on ${application}`,
  rotateRegistryCredentials: (application: string, registry: string) =>
    `Update the ${registry} credentials of ${application}`,
  setEnv: (application: string, keys: string[]) => `Set ${keys.join(", ")} on ${application}`,
  createDomain: (host: string, port: number) => `Route ${host} to port ${port}`,
  updateDomain: (host: string, port: number) => `Route ${host} to port ${port} instead`,
  enableHttps: (host: string) => `Enable HTTPS with Let's Encrypt on ${host}`,
  disableHttps: (host: string) => `Disable HTTPS on ${host}`,
  deploy: (application: string, image: string) => `Deploy ${image} to ${application}`,
} as const

export const DOKPLOY_PROGRESS_COPY = {
  deploymentQueued: (application: string, deploymentId: string) =>
    `  dokploy deployment ${deploymentId} of ${application} started`,
  deploymentTracking: (application: string, deploymentId: string) =>
    `  dokploy tracking deployment ${deploymentId} of ${application}`,
  deploymentDone: (application: string, deploymentId: string) =>
    `  dokploy deployment ${deploymentId} of ${application} is done`,
  alreadyDeployed: (application: string, deploymentId: string) =>
    `  dokploy ${application} already runs this revision (deployment ${deploymentId})`,
  dnsReady: (host: string) => `  dokploy DNS for ${host} is ready, enabling HTTPS`,
} as const

export const DOKPLOY_ERROR_MESSAGES = {
  unauthorized:
    'Dokploy rejected the API key. Check DOKPLOY_API_TOKEN or run "deploy-kit credentials set dokploy".',
  forbidden: (operation: string, message: string) =>
    `The Dokploy API key is not allowed to perform ${operation}: ${message}`,
  notFound: (operation: string, message: string) =>
    `Dokploy could not find what deploy-kit needed while ${operation}: ${message}`,
  rejected: (operation: string, status: number, message: string) =>
    `Dokploy rejected ${operation} (HTTP ${status}): ${message}`,
  unavailable: (operation: string, status: number, attempts: number) =>
    `Dokploy kept failing while ${operation}: HTTP ${status} after ${attempts} attempt(s).`,
  network: (operation: string, reason: string, attempts: number) =>
    `Could not reach Dokploy while ${operation} after ${attempts} attempt(s): ${reason}`,
  noMessage: "no message",
  unexpectedResponse: (operation: string) =>
    `Dokploy returned an unexpected response while ${operation}. Check that dokploy.url points to the Dokploy instance.`,
  invalidChange: (changeId: string) => `Change ${changeId} is not a valid Dokploy change.`,
  ambiguous: (kind: string, name: string, scope: string) =>
    `Dokploy has several ${kind}s named ${name} in ${scope}. Rename or remove the extras, then plan again.`,
  foreignSource: (application: string, sourceType: string) =>
    `The Dokploy application ${application} is already deployed from a ${sourceType} source. deploy-kit only manages applications that run a Docker image. Rename it in deploy-kit.yaml or in Dokploy.`,
  duplicateDomain: (host: string, application: string) =>
    `${host} is attached to ${application} more than once in Dokploy. Remove the duplicate, then plan again.`,
  missingSecret: (name: string) =>
    `The secret ${name} has no value. Set the ${name} environment variable when running deploy-kit.`,
  missingParent: (changeId: string, kind: string, name: string) =>
    `Change ${changeId} needs the ${kind} ${name}, which does not exist in Dokploy. Run "deploy-kit deploy" to plan again.`,
  drifted: (changeId: string) =>
    `The Dokploy state for ${changeId} changed after the plan was made. Nothing was modified. Run "deploy-kit deploy" to plan again.`,
  notVerified: (changeId: string, attempts: number) =>
    `Dokploy accepted ${changeId}, but did not show the expected state after ${attempts} check(s).`,
  missingRegistryCredential: (changeId: string) =>
    `Change ${changeId} needs registry credentials. Set GHCR_TOKEN or run "deploy-kit credentials set ghcr".`,
  notConfigured: (application: string, image: string) =>
    `${application} does not run ${image} yet, so it was not deployed. Run "deploy-kit deploy" to plan again.`,
  imageMissing: (image: string) =>
    `The image ${image} is not in the registry yet, so nothing was deployed. Push it, then run "deploy-kit resume".`,
  registryDenied: (image: string, status: number) =>
    `The registry refused access to ${image} (HTTP ${status}). Set GHCR_TOKEN or run "deploy-kit credentials set ghcr" with a token that can read packages.`,
  registryFailed: (image: string, status: number) =>
    `The registry answered HTTP ${status} while checking ${image}.`,
  registryUnreachable: (image: string, reason: string, attempts: number) =>
    `Could not reach the registry while checking ${image} after ${attempts} attempt(s): ${reason}`,
  registryChallenge: (image: string) =>
    `The registry asked for an authentication scheme deploy-kit does not support while checking ${image}.`,
  deploymentFailed: (application: string, deploymentId: string, status: string, reason: string) =>
    `Dokploy deployment ${deploymentId} of ${application} ended with status ${status}: ${reason}. Fix the cause, then run "deploy-kit resume".`,
  deploymentNotStarted: (application: string, attempts: number) =>
    `Dokploy accepted the deployment of ${application}, but it did not appear after ${attempts} check(s). Run "deploy-kit resume" to look again.`,
  deploymentTimeout: (application: string, deploymentId: string, attempts: number) =>
    `Dokploy deployment ${deploymentId} of ${application} was still running after ${attempts} check(s). Run "deploy-kit resume" to keep tracking it.`,
  dnsNotReady: (host: string, reason: string) =>
    `HTTPS was not enabled on ${host} because its DNS is not ready: ${reason}`,
} as const
