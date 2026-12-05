import { z } from "zod"

const idSchema = z.string().min(1)
const optionalText = z.string().nullish()

export const dokployApplicationSummarySchema = z.object({
  applicationId: idSchema,
  name: z.string(),
})

export const dokployEnvironmentSchema = z.object({
  environmentId: idSchema,
  name: z.string(),
  applications: z.array(dokployApplicationSummarySchema).nullish(),
})

export const dokployProjectSchema = z.object({
  projectId: idSchema,
  name: z.string(),
  environments: z.array(dokployEnvironmentSchema).nullish(),
})

export const dokployProjectsSchema = z.array(dokployProjectSchema)

export const dokployDomainSchema = z.object({
  domainId: idSchema,
  host: z.string(),
  https: z.boolean(),
  port: z.number().int().nullish(),
  path: optionalText,
  certificateType: optionalText,
  domainType: optionalText,
})

export const dokployDeploymentSchema = z.object({
  deploymentId: idSchema,
  title: z.string(),
  status: optionalText,
  createdAt: z.string(),
  errorMessage: optionalText,
})

export const dokployDeploymentsSchema = z.array(dokployDeploymentSchema)

export const dokployApplicationSchema = z.object({
  applicationId: idSchema,
  name: z.string(),
  sourceType: optionalText,
  dockerImage: optionalText,
  username: optionalText,
  password: optionalText,
  registryUrl: optionalText,
  env: optionalText,
  buildArgs: optionalText,
  buildSecrets: optionalText,
  createEnvFile: z.boolean().nullish(),
  domains: z.array(dokployDomainSchema).nullish(),
  deployments: z.array(dokployDeploymentSchema).nullish(),
})

export const dokployErrorSchema = z.object({
  message: z.string().optional(),
  code: z.string().optional(),
})
