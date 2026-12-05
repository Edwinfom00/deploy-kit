import { z } from "zod"

export const registryTokenSchema = z
  .object({
    token: z.string().min(1).optional(),
    access_token: z.string().min(1).optional(),
  })
  .refine((body) => body.token !== undefined || body.access_token !== undefined)
