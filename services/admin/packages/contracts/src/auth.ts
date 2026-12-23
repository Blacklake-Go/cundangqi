import { z } from 'zod'

export const emailSchema = z.string().trim().email().max(254).toLowerCase()
const passwordInput = z.string().min(1).max(128)
export const newPasswordSchema = z
  .string()
  .min(8)
  .max(128)
  .refine((value) => [...value].length >= 8 && value.trim().length > 0, '请输入至少 8 个字符的密码')
export const loginSchema = z.object({ email: emailSchema, password: passwordInput }).strict()
export const changePasswordSchema = z.strictObject({ currentPassword: passwordInput, password: newPasswordSchema })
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

export const usesPasswordOnly = (roles: readonly string[]) => roles.includes('role_super_admin')

export function hasRecentVerification(admin: {
  roles: readonly string[]
  mfaAt: string | null
  passwordVerifiedAt?: string | null
}) {
  if (usesPasswordOnly(admin.roles)) {
    const age = admin.passwordVerifiedAt ? Date.now() - Date.parse(admin.passwordVerifiedAt) : NaN
    return Number.isFinite(age) && age >= 0
  }
  const timestamp = admin.mfaAt
  const age = timestamp ? Date.now() - Date.parse(timestamp) : Infinity
  return age >= 0 && age < 15 * 60 * 1000
}
