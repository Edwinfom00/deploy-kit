export const CONFIG_FILE_NAME = "deploy-kit.yaml"

export const CONFIG_VERSION = 1

export const CONFIG_ERROR_MESSAGES = {
  notFound: (path: string) => `Configuration file not found: ${path}. Run "deploy-kit init" first.`,
  unreadable: (path: string, reason: string) => `Could not read ${path}: ${reason}`,
  invalidYaml: (path: string, reason: string) => `${path} is not valid YAML: ${reason}`,
  invalidConfig: (path: string) => `${path} does not match the deploy-kit configuration schema.`,
  alreadyExists: (path: string) => `${path} already exists. Pass --force to overwrite it.`,
  writeFailed: (path: string, reason: string) => `Could not write ${path}: ${reason}`,
  environmentRequired: (names: string[]) =>
    `Several environments are defined (${names.join(", ")}). Choose one with --environment.`,
  unknownEnvironment: (name: string, names: string[]) =>
    `Unknown environment "${name}". Defined environments: ${names.join(", ")}.`,
  hostOutsideZone: "The host must equal the zone or be a subdomain of it.",
  apexRequiresAddress: "An apex domain must target an IPv4 or IPv6 address, not a hostname.",
  duplicateHost: "Each host may appear only once per environment.",
  secretAlsoInEnv: "A variable cannot be both a plain env value and a secret.",
  noEnvironments: "Define at least one environment.",
  invalidSlug: "Use lowercase letters, digits and dashes, starting with a letter or digit.",
  invalidRepository: 'Use the "owner/name" form.',
  invalidImage: 'Use a GHCR reference such as "ghcr.io/owner/app".',
  invalidHostname: "Use a fully qualified hostname such as app.example.com.",
  invalidEnvKey: "Use uppercase letters, digits and underscores, starting with a letter.",
  invalidTag:
    "Use a Docker tag: letters, digits, underscores, dots and dashes, at most 128 characters.",
} as const

export const INIT_COPY = {
  created: (path: string) => `Created ${path}`,
  nextSteps:
    'Next: edit the file, store credentials with "deploy-kit credentials set <key>", then run "deploy-kit plan".',
} as const

export const VALIDATE_COPY = {
  valid: (path: string, environments: string[]) =>
    `${path} is valid. Environments: ${environments.join(", ")}.`,
} as const

export const CONFIG_TEMPLATE = `version: 1
project: my-app
repository: my-org/my-app

registry:
  provider: ghcr
  image: ghcr.io/my-org/my-app

github:
  workflow: .github/workflows/deploy.yml
  branch: main

dokploy:
  url: https://dokploy.example.com

dns:
  provider: hostinger
  ttl: 3600

environments:
  production:
    domains:
      - host: app.example.com
        zone: example.com
        target: 203.0.113.10
    app:
      port: 3000
      tag: latest
      https: true
      env:
        NODE_ENV: production
      secrets:
        - DATABASE_URL
`
