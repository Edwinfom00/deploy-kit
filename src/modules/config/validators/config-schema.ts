import { isIP } from "node:net"
import { z } from "zod"
import { CONFIG_ERROR_MESSAGES, CONFIG_VERSION } from "@/modules/config/constants"

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const GHCR_IMAGE_PATTERN = /^ghcr\.io\/[a-z0-9._-]+(\/[a-z0-9._-]+)+$/
const HOSTNAME_PATTERN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const ENV_KEY_PATTERN = /^[A-Z][A-Z0-9_]*$/
const IMAGE_TAG_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/

export const MIN_DNS_TTL = 60
export const MAX_DNS_TTL = 86_400
export const DEFAULT_DNS_TTL = 3_600
export const MIN_PORT = 1
export const MAX_PORT = 65_535
export const DEFAULT_IMAGE_TAG = "latest"

const slugSchema = z.string().regex(SLUG_PATTERN, CONFIG_ERROR_MESSAGES.invalidSlug)

const hostnameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(HOSTNAME_PATTERN, CONFIG_ERROR_MESSAGES.invalidHostname)

const envKeySchema = z.string().regex(ENV_KEY_PATTERN, CONFIG_ERROR_MESSAGES.invalidEnvKey)

export const domainSchema = z
  .strictObject({
    host: hostnameSchema,
    zone: hostnameSchema,
    target: z.union([z.ipv4(), z.ipv6(), hostnameSchema]),
  })
  .refine((domain) => domain.host === domain.zone || domain.host.endsWith(`.${domain.zone}`), {
    message: CONFIG_ERROR_MESSAGES.hostOutsideZone,
    path: ["host"],
  })
  .refine((domain) => domain.host !== domain.zone || isIP(domain.target) !== 0, {
    message: CONFIG_ERROR_MESSAGES.apexRequiresAddress,
    path: ["target"],
  })

const appSchema = z
  .strictObject({
    port: z.number().int().min(MIN_PORT).max(MAX_PORT),
    env: z.record(envKeySchema, z.string()).default({}),
    secrets: z.array(envKeySchema).default([]),
    tag: z
      .string()
      .regex(IMAGE_TAG_PATTERN, CONFIG_ERROR_MESSAGES.invalidTag)
      .default(DEFAULT_IMAGE_TAG),
    https: z.boolean().default(true),
  })
  .refine((app) => app.secrets.every((secret) => !(secret in app.env)), {
    message: CONFIG_ERROR_MESSAGES.secretAlsoInEnv,
    path: ["secrets"],
  })

export const environmentSchema = z.strictObject({
  branch: z.string().min(1).optional(),
  domains: z
    .array(domainSchema)
    .default([])
    .refine((domains) => new Set(domains.map((domain) => domain.host)).size === domains.length, {
      message: CONFIG_ERROR_MESSAGES.duplicateHost,
    }),
  app: appSchema,
})

export const configSchema = z.strictObject({
  version: z.literal(CONFIG_VERSION),
  project: slugSchema,
  repository: z.string().regex(REPOSITORY_PATTERN, CONFIG_ERROR_MESSAGES.invalidRepository),
  registry: z.strictObject({
    provider: z.literal("ghcr").default("ghcr"),
    image: z.string().regex(GHCR_IMAGE_PATTERN, CONFIG_ERROR_MESSAGES.invalidImage),
  }),
  github: z
    .strictObject({
      workflow: z.string().min(1).default(".github/workflows/deploy.yml"),
      branch: z.string().min(1).default("main"),
    })
    .prefault({}),
  dokploy: z.strictObject({
    url: z.url({ protocol: /^https?$/ }),
    project: slugSchema.optional(),
    serverId: z.string().min(1).optional(),
  }),
  dns: z
    .strictObject({
      provider: z.literal("hostinger").default("hostinger"),
      ttl: z.number().int().min(MIN_DNS_TTL).max(MAX_DNS_TTL).default(DEFAULT_DNS_TTL),
    })
    .prefault({}),
  environments: z
    .record(slugSchema, environmentSchema)
    .refine((environments) => Object.keys(environments).length > 0, {
      message: CONFIG_ERROR_MESSAGES.noEnvironments,
    }),
})
