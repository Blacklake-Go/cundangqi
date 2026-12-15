import { z } from 'zod'

export const emailSchema = z.string().trim().email().max(254).toLowerCase()
const passwordInput = z.string().min(1).max(128)
const commonPasswords = new Set([
  '123456789012345', '1234567890123456', '12345678901234567890',
  'passwordpassword', 'password12345678', 'qwertyuiopasdfgh', 'qwertyuiopasdfghjkl',
  'administrator123', 'supdancepassword', 'cundangqipassword',
])
export const newPasswordSchema = z
  .string()
  .min(15)
  .max(128)
  .refine((value) => [...value].length >= 15 && value.trim().length > 0, '请输入至少 15 个字符的密码')
  .refine((value) => !commonPasswords.has(value.trim().toLowerCase()), '请换一个不常见的密码')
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
  const timestamp = usesPasswordOnly(admin.roles) ? admin.passwordVerifiedAt : admin.mfaAt
  const age = timestamp ? Date.now() - Date.parse(timestamp) : Infinity
  return age >= 0 && age < 15 * 60 * 1000
}
