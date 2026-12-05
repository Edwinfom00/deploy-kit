import { z } from "zod"
import { CHANGE_ACTIONS, CHANGE_STAGES } from "@/modules/providers/constants"
import {
  DOCKER_TAG_PATTERN,
  ENV_VARIABLE_PATTERN,
  IMAGE_REPOSITORY_PATTERN,
  PORT_RANGE,
  REVISION_PATTERN,
} from "@/modules/providers/constants/dokploy"
import { DNS_HOSTNAME_PATTERN } from "@/modules/providers/constants/hostinger"
import { managedDnsRecordSchema } from "@/modules/providers/validators/dns-change-schemas"

const nameSchema = z.string().min(1)
const portSchema = z.number().int().min(PORT_RANGE.min).max(PORT_RANGE.max)
const envKeySchema = z.string().regex(ENV_VARIABLE_PATTERN)

export const imageReferenceSchema = z.strictObject({
  registry: z.string().regex(DNS_HOSTNAME_PATTERN),
  repository: z.string().regex(IMAGE_REPOSITORY_PATTERN),
  tag: z.string().regex(DOCKER_TAG_PATTERN),
})

const targetSchema = z.strictObject({
  url: z.url({ protocol: /^https?$/ }),
  project: nameSchema,
  environment: nameSchema,
  application: nameSchema,
  serverId: nameSchema.nullable(),
  secretNames: z.array(envKeySchema),
})

const dockerSourceSchema = z.strictObject({
  image: z.string().nullable(),
  registryUrl: z.string().nullable(),
  username: z.string().nullable(),
})

const withTarget = { target: targetSchema }

export const dokployPayloadSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("project"), ...withTarget }),
  z.strictObject({ kind: z.literal("environment"), ...withTarget }),
  z.strictObject({ kind: z.literal("application"), ...withTarget }),
  z.strictObject({
    kind: z.literal("image"),
    ...withTarget,
    image: imageReferenceSchema,
    username: nameSchema,
    authenticated: z.boolean(),
    previous: dockerSourceSchema.nullable(),
  }),
  z.strictObject({
    kind: z.literal("env"),
    ...withTarget,
    values: z.record(envKeySchema, z.string()),
    secrets: z.array(envKeySchema),
    previous: z.record(envKeySchema, z.string().nullable()),
  }),
  z.strictObject({
    kind: z.literal("domain"),
    ...withTarget,
    host: z.string().regex(DNS_HOSTNAME_PATTERN),
    port: portSchema,
    previous: z.strictObject({ port: z.number().int().nullable() }).nullable(),
  }),
  z.strictObject({
    kind: z.literal("https"),
    ...withTarget,
    host: z.string().regex(DNS_HOSTNAME_PATTERN),
    enabled: z.boolean(),
    zone: z.string().regex(DNS_HOSTNAME_PATTERN).nullable(),
    record: managedDnsRecordSchema.nullable(),
  }),
  z.strictObject({
    kind: z.literal("deployment"),
    ...withTarget,
    image: imageReferenceSchema,
    username: nameSchema,
    authenticated: z.boolean(),
    revision: z.string().regex(REVISION_PATTERN),
  }),
])

export const dokployChangeSchema = z.object({
  id: nameSchema,
  provider: z.literal("dokploy"),
  action: z.enum(CHANGE_ACTIONS),
  stage: z.enum(CHANGE_STAGES).optional(),
  payload: dokployPayloadSchema,
})
