export * from './auth'
import { z } from 'zod'
import { appKey, env } from '@cundangqi/validation'

export const appTabs = ['basic', 'versions', 'releases', 'config', 'maintenance', 'flags', 'sharing'] as const
export type AppTab = (typeof appTabs)[number]
export type AppShareCovers = {
  friendImageUrl: string | null
  timelineImageUrl: string | null
  updatedAt: string | null
  revision: number
}
export type MacClientConfig = {
  websiteUrl: string | null
  iosDownloadUrl: string | null
  androidDownloadUrl: string | null
  wechatQrImageUrl: string | null
  wechatQrCaption: string
  websiteIconUrl: string | null
  wechatIconUrl: string | null
  iosIconUrl: string | null
  androidIconUrl: string | null
  updatedAt: string | null
  revision: number
}
export type MacClientAssetUpload = {
  url: string
  adminUrl: string
  filename: string
}
export const appPreviewPages = {
  versions: 'ADMIN-APP-003',
  releases: 'ADMIN-APP-004',
  maintenance: 'ADMIN-APP-006',
  flags: 'ADMIN-APP-005',
} as const
export const growthPeriods = ['7d', '30d', '90d'] as const
export const growthDataSchema = z.object({
  trend: z.array(
    z.object({ date: z.iso.date(), miniProgram: z.int(), web: z.int(), mobile: z.int(), unknown: z.int() }),
  ),
  occupations: z.array(z.object({ label: z.string(), count: z.int() })),
})
export const querySchema = z.strictObject({
  q: z.string().trim().max(128).optional(),
  status: z.string().max(64).optional(),
  channel: z.enum(['wechat_miniprogram', 'web', 'ios', 'android']).optional(),
  profession: z.string().trim().min(1).max(100).optional(),
  category: z.string().trim().min(1).max(60).optional(),
  date: z.iso.date().optional(),
  differenceId: z.uuid().optional(),
  app: appKey.optional(),
  env: env.optional(),
  appTab: z.enum(appTabs).optional(),
  period: z.enum([...growthPeriods, 'today']).optional(),
  requestKind: z.enum(['access', 'correction', 'export', 'deletion', 'consultation']).optional(),
  tab: z.enum(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16']).optional(),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  sort: z.string().max(80).optional(),
  dir: z.enum(['asc', 'desc']).default('desc'),
})
export const pageListFilters: Record<string, readonly string[]> = {
  'ADMIN-DASH-001': ['channel'],
  'ADMIN-USER-001': ['channel', 'profession'],
  'ADMIN-USER-004': ['channel'],
  'ADMIN-USER-006': ['requestKind'],
  'ADMIN-BIZ-001': ['category', 'date'],
  'ADMIN-FIN-004': ['differenceId'],
  'ADMIN-DATA-001': ['period'],
  'ADMIN-AG-010': ['period'],
  'ADMIN-APP-002': ['appTab'],
  'ADMIN-APP-003': ['app'],
  'ADMIN-APP-004': ['app'],
  'ADMIN-APP-005': ['app', 'env'],
  'ADMIN-APP-006': ['app', 'env'],
}
export const dedicatedListFilters = [...new Set(Object.values(pageListFilters).flat())]
export type ListQuery = z.infer<typeof querySchema> & { id?: string }
export type DisableHistoryItem = {
  id: string
  rootId: string
  executedAt: string
  operator: string
  reviewNote: string | null
}
export type Result = {
  nativeFinanceSnapshots?: boolean
  nativeFinanceAdjustments?: boolean
  disabledFilters?: Record<string, string>
  nativeSessionRevocation?: boolean
  rows: Record<string, unknown>[]
  total: number
  facets?: { professions?: string[]; categories?: string[] }
  disableHistory?: DisableHistoryItem[]
  appPreview?: { rows: Record<string, unknown>[]; total: number }
  growth?: z.infer<typeof growthDataSchema>
  metrics?: Record<string, string | number>
}
export type Admin = {
  id: string
  name: string
  roles: string[]
  permissions: string[]
  mfaAt: string | null
  passwordVerifiedAt?: string | null
}
export * from './commands'

export * from './client-release'
