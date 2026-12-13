import { z } from 'zod'

export const emailSchema = z.string().trim().email().max(254).toLowerCase()
export const newPasswordSchema = z
  .string()
  .min(12)
  .max(128)
  .regex(/[A-Za-z]/)
  .regex(/[0-9]/)
  .regex(/[^A-Za-z0-9\s]/)
export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict()
export const mfaSchema = z
  .object({
    code: z
      .string()
      .regex(/^\d{6}$/)
      .or(z.string().regex(/^[A-Za-z0-9_-]{22,64}$/)),
  })
  .strict()
export const resetRequestSchema = z.object({ email: emailSchema }).strict()
export const resetSchema = resetRequestSchema.extend({
  code: z.string().regex(/^\d{8}$/),
  password: newPasswordSchema,
})
