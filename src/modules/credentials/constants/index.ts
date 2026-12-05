export const CREDENTIAL_KEYS = ["dokploy", "github", "ghcr", "hostinger"] as const

export const CREDENTIAL_ENV_VARS = {
  dokploy: "DOKPLOY_API_TOKEN",
  github: "GITHUB_TOKEN",
  ghcr: "GHCR_TOKEN",
  hostinger: "HOSTINGER_API_TOKEN",
} as const satisfies Record<(typeof CREDENTIAL_KEYS)[number], string>

export const CREDENTIALS_HOME_ENV_VAR = "DEPLOY_KIT_HOME"
export const CREDENTIALS_APP_DIRECTORY = "deploy-kit"
export const CREDENTIALS_FILE_NAME = "credentials.json"
export const CREDENTIALS_STORE_VERSION = 1
export const CREDENTIALS_FILE_MODE = 0o600
export const CREDENTIALS_DIRECTORY_MODE = 0o700
export const REDACTED_VALUE = "[redacted]"

export const CREDENTIALS_ERROR_MESSAGES = {
  unknownKey: (key: string) =>
    `Unknown credential "${key}". Expected one of: ${CREDENTIAL_KEYS.join(", ")}.`,
  emptyValue: "The credential value is empty.",
  missing: (key: string, envVar: string) =>
    `Missing credential "${key}". Set ${envVar} or run "deploy-kit credentials set ${key}".`,
  corruptStore: (path: string) => `The credential store at ${path} is corrupt.`,
  readFailed: (path: string, reason: string) => `Could not read ${path}: ${reason}`,
  writeFailed: (path: string, reason: string) => `Could not write ${path}: ${reason}`,
  inputFailed: (reason: string) => `Could not read the credential value: ${reason}`,
} as const

export const CREDENTIALS_COPY = {
  prompt: (key: string) => `Value for "${key}":`,
  saved: (key: string, path: string) => `Saved "${key}" to ${path}`,
  removed: (key: string) => `Removed "${key}" from the credential store`,
  notStored: (key: string) => `"${key}" was not in the credential store`,
  listRow: (key: string, envVar: string, source: string) =>
    `${key.padEnd(10)} ${envVar.padEnd(22)} ${source}`,
  listHeader: `${"KEY".padEnd(10)} ${"ENV VAR".padEnd(22)} SOURCE`,
  storeLocation: (path: string) => `Store: ${path}`,
} as const
