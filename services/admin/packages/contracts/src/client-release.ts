import { z } from 'zod'
import { appKey, env, version } from '@cundangqi/validation'

export const clientReleaseContextSchema = z.strictObject({
  app: appKey.exclude(['admin']),
  environment: env,
})
export const clientReleaseQuerySchema = z.strictObject({ version })
export const clientReleaseSchema = z.strictObject({
  app: clientReleaseContextSchema.shape.app,
  version,
  registeredVersion: version.nullable(),
  minimumVersion: version.nullable(),
  upgradeRequired: z.boolean(),
  maintenance: z.strictObject({
    active: z.boolean(),
    notice: z.string().nullable(),
    expectedRecoveryAt: z.iso.datetime().nullable(),
    allowExistingSessions: z.boolean().nullable(),
  }),
  features: z.record(z.string(), z.boolean()),
})

export type ClientReleaseContext = z.infer<typeof clientReleaseContextSchema>
export type ClientRelease = z.infer<typeof clientReleaseSchema>
