import { z } from 'zod'
export const reason = z.string().trim().min(1).max(500)
export const env = z.enum(['DEV', 'STAGING', 'PROD'])
export const appKey = z.enum(['mini_program', 'ios', 'android', 'admin', 'web'])
export const version = z.string().regex(/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/)
