import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto'
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  type INestApplication,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { DataSource } from 'typeorm'
import { z } from 'zod'
import { V3_READER } from './console'
import { RequirePermission, audit, type AdminRequest } from './security'

export type SocialAuthRegion = 'cn' | 'intl'
export type SocialAuthStatus =
  | 'unconfigured'
  | 'credentials_required'
  | 'ready'
  | 'online'
  | 'unsupported'

interface ProviderMeta {
  id: string
  name: string
  platform: string
  region: SocialAuthRegion
  icon: string
  defaultPath: string
  loginScopes: string[]
  docUrl?: string
  probeUrl?: string
  unsupported?: boolean
  isMiniProgramQr?: boolean
}

const PROVIDER_LIST: ProviderMeta[] = [
  {
    id: 'wechat_miniprogram',
    name: '微信小程序码登录',
    platform: 'WeChat Mini Program getWXACodeUnlimit',
    region: 'cn',
    icon: 'wechat',
    defaultPath: '/api/v1/client/auth/wechat-qr/confirm',
    loginScopes: ['jscode2session', 'getwxacodeunlimit'],
    docUrl: 'https://mp.weixin.qq.com/',
    probeUrl: 'https://api.weixin.qq.com/cgi-bin/stable_token',
    isMiniProgramQr: true,
  },
  {
    id: 'qq',
    name: 'QQ 登录',
    platform: 'QQ Connect 网页授权',
    region: 'cn',
    icon: 'qq',
    defaultPath: '/api/v1/client/auth/social/qq/callback',
    loginScopes: ['get_user_info'],
    docUrl: 'https://connect.qq.com/',
    probeUrl: 'https://graph.qq.com/oauth2.0/authorize',
  },
  {
    id: 'wechat',
    name: '微信登录',
    platform: 'WeChat Open Platform / 服务号授权',
    region: 'cn',
    icon: 'wechat',
    defaultPath: '/api/v1/client/auth/social/wechat/callback',
    loginScopes: ['snsapi_login'],
    docUrl: 'https://open.weixin.qq.com/',
    probeUrl: 'https://open.weixin.qq.com/connect/qrconnect',
  },
  {
    id: 'douyin',
    name: '抖音登录',
    platform: 'Douyin Login Kit',
    region: 'cn',
    icon: 'douyin',
    defaultPath: '/api/v1/client/auth/social/douyin/callback',
    loginScopes: ['user_info'],
    docUrl: 'https://open.douyin.com/',
    probeUrl: 'https://open.douyin.com/platform/oauth/connect/',
  },
  {
    id: 'bilibili',
    name: '哔哩哔哩登录',
    platform: '哔哩哔哩网页授权 OAuth 2.0',
    region: 'cn',
    icon: 'bilibili',
    defaultPath: '/api/v1/client/auth/social/bilibili/callback',
    loginScopes: ['USER_INFO'],
    docUrl: 'https://open.bilibili.com/',
    probeUrl: 'https://passport.bilibili.com/register/pc_oauth2.html',
  },
  {
    id: 'google',
    name: 'Google 登录',
    platform: 'Google Identity Services',
    region: 'intl',
    icon: 'google',
    defaultPath: '/api/v1/client/auth/social/google/callback',
    loginScopes: ['openid', 'profile', 'email'],
    docUrl: 'https://developers.google.com/identity',
    probeUrl: 'https://accounts.google.com/.well-known/openid-configuration',
  },
  {
    id: 'x',
    name: 'X 登录',
    platform: 'X OAuth 2.0 with PKCE',
    region: 'intl',
    icon: 'x',
    defaultPath: '/api/v1/client/auth/social/x/callback',
    loginScopes: ['users.read', 'tweet.read'],
    docUrl: 'https://developer.x.com/',
    probeUrl: 'https://api.x.com/2/oauth2/token',
  },
  {
    id: 'instagram',
    name: 'Instagram 登录',
    platform: 'Instagram',
    region: 'intl',
    icon: 'instagram',
    defaultPath: '/api/v1/client/auth/social/instagram/callback',
    loginScopes: [],
    unsupported: true,
  },
  {
    id: 'tiktok',
    name: 'TikTok 登录',
    platform: 'TikTok Login Kit',
    region: 'intl',
    icon: 'tiktok',
    defaultPath: '/api/v1/client/auth/social/tiktok/callback',
    loginScopes: ['user.info.basic'],
    docUrl: 'https://developers.tiktok.com/',
    probeUrl: 'https://open.tiktokapis.com/v2/oauth/token/',
  },
]

const PROVIDER_MAP = new Map<string, ProviderMeta>(PROVIDER_LIST.map((item) => [item.id, item]))

interface StoredProviderConfig {
  enabled: boolean
  clientId: string
  clientSecretEnc: string
  customRedirectUrl: string
  scopes: string[]
  requestUnionId?: boolean
  iconLightUrl: string
  iconDarkUrl: string
  qrPage?: string
  qrEnvVersion?: 'release' | 'trial' | 'develop'
  verifiedLoginAt?: string | null
  updatedAt?: string
  authorizationNonce?: string
}

interface OperationalPolicies {
  autoDirectRegistration: boolean
  mandatoryEmailOnboarding: boolean
  signupBonusCredits: number
  orphanAccountSafety: boolean
}

interface SettingsRow {
  revision: string
  platform_available: boolean
  default_fallback_region: SocialAuthRegion
  providers_json: Record<string, StoredProviderConfig>
  policies_json: OperationalPolicies
  updated_at: Date | string
}

const DEFAULT_POLICIES: OperationalPolicies = {
  autoDirectRegistration: true,
  mandatoryEmailOnboarding: false,
  signupBonusCredits: 0,
  orphanAccountSafety: true,
}

const providerUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  clientId: z.string().max(256).optional(),
  clientSecret: z.string().max(1024).optional(),
  customRedirectUrl: z.string().max(512).optional(),
  scopes: z.array(z.string().max(64)).max(16).optional(),
  requestUnionId: z.boolean().optional(),
  iconLightUrl: z.string().max(512).optional(),
  iconDarkUrl: z.string().max(512).optional(),
  qrPage: z.string().max(128).optional(),
  qrEnvVersion: z.enum(['release', 'trial', 'develop']).optional(),
})

const updateSettingsSchema = z.object({
  revision: z.string().min(1).max(128),
  platformAvailable: z.boolean().optional(),
  defaultFallbackRegion: z.enum(['cn', 'intl']).optional(),
  providers: z.record(z.string(), providerUpdateSchema).optional(),
})

const updatePoliciesSchema = z.object({
  revision: z.string().min(1).max(128),
  autoDirectRegistration: z.boolean(),
  mandatoryEmailOnboarding: z.boolean(),
  signupBonusCredits: z.number().int().min(0).max(100000).default(0),
  orphanAccountSafety: z.boolean().default(true),
})

const uploadIconSchema = z.object({
  contentType: z.enum(['image/png', 'image/webp', 'image/jpeg']),
  dataBase64: z.string().min(16).max(7_000_000),
})

function encryptionKey(): Buffer {
  const hex = process.env.ADMIN_MFA_KEY
  if (!hex || !/^[0-9a-f]{64}$/i.test(hex)) {
    throw new ServiceUnavailableException('管理员加密密钥未配置')
  }
  return Buffer.from(hex, 'hex')
}

function encryptProviderSecret(providerId: string, plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  cipher.setAAD(Buffer.from('social-auth:' + providerId))
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
}

function decryptProviderSecret(providerId: string, encoded: string): string {
  if (!encoded) return ''
  try {
    const raw = Buffer.from(encoded, 'base64')
    if (raw.length < 29) return ''
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), raw.subarray(0, 12))
    decipher.setAAD(Buffer.from('social-auth:' + providerId))
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return ''
  }
}

export function maskClientId(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed.length <= 4) return '****'
  return '****' + trimmed.slice(-4)
}

export function maskSecret(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed.length <= 4) return '••••••••'
  return '••••••••' + trimmed.slice(-4)
}

function isMaskedPreview(value: string): boolean {
  return value.includes('*') || value.includes('•')
}

function publicOrigin(req?: Request): string {
  const configured = (process.env.PUBLIC_ORIGIN || process.env.ADMIN_ORIGIN || '').trim().replace(/\/+$/, '')
  if (configured) return configured
  const host = req?.headers.host
  if (host) {
    const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https'
    return `${proto}://${host}`
  }
  return 'https://todo.supdance.com'
}

function extractClientIp(req: Request): { ip: string; source: string } {
  const headers: [string, string | string[] | undefined][] = [
    ['cf-connecting-ip', req.headers['cf-connecting-ip']],
    ['x-real-ip', req.headers['x-real-ip']],
    ['x-forwarded-for', req.headers['x-forwarded-for']],
  ]
  for (const [name, raw] of headers) {
    const first = Array.isArray(raw) ? raw[0] : raw
    if (!first) continue
    const candidate = first.split(',')[0].trim().replace(/^::ffff:/, '')
    if (candidate) return { ip: candidate, source: name }
  }
  const remote = (req.ip || req.socket?.remoteAddress || '127.0.0.1').replace(/^::ffff:/, '')
  return { ip: remote, source: 'remote-addr' }
}

function isPrivateIp(ip: string): boolean {
  return (
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    ip.startsWith('fc') ||
    ip.startsWith('fd')
  )
}

function detectRegion(
  req: Request,
  fallback: SocialAuthRegion,
): { ip: string; source: string; region: SocialAuthRegion; label: string } {
  const { ip, source } = extractClientIp(req)
  const countryHeader = String(
    req.headers['cf-ipcountry'] || req.headers['x-country-code'] || req.headers['x-vercel-ip-country'] || '',
  )
    .trim()
    .toUpperCase()
  let region: SocialAuthRegion = fallback
  if (countryHeader === 'CN') {
    region = 'cn'
  } else if (countryHeader && countryHeader !== 'XX' && countryHeader !== 'T1') {
    region = 'intl'
  } else if (isPrivateIp(ip)) {
    region = fallback
  }
  return {
    ip,
    source,
    region,
    label: region === 'cn' ? '中国大陆' : '海外/港澳台',
  }
}

function defaultProviders(): Record<string, StoredProviderConfig> {
  const record: Record<string, StoredProviderConfig> = {}
  for (const meta of PROVIDER_LIST) {
    record[meta.id] = {
      enabled: Boolean(meta.isMiniProgramQr && resolveEnvFallback(meta.id)),
      clientId: '',
      clientSecretEnc: '',
      customRedirectUrl: '',
      scopes: [...meta.loginScopes],
      iconLightUrl: '',
      iconDarkUrl: '',
      ...(meta.isMiniProgramQr
        ? {
            qrPage: process.env.WECHAT_MINI_PROGRAM_QR_PAGE || 'pages/auth/login/index',
            qrEnvVersion: 'release' as const,
          }
        : {}),
      verifiedLoginAt: null,
      authorizationNonce: randomBytes(8).toString('hex'),
    }
  }
  return record
}

async function ensureSettingsRow(db: DataSource): Promise<SettingsRow> {
  const existing = (await db.query(
    'SELECT revision, platform_available, default_fallback_region, providers_json, policies_json, updated_at FROM social_auth_settings WHERE id=1',
  )) as SettingsRow[]
  if (existing.length) return existing[0]
  const initialRevision = randomUUID()
  const initialProviders = defaultProviders()
  await db.query(
    `INSERT INTO social_auth_settings(id, revision, platform_available, default_fallback_region, providers_json, policies_json)
     VALUES (1, $1, true, 'cn', $2::jsonb, $3::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [initialRevision, JSON.stringify(initialProviders), JSON.stringify(DEFAULT_POLICIES)],
  )
  const rows = (await db.query(
    'SELECT revision, platform_available, default_fallback_region, providers_json, policies_json, updated_at FROM social_auth_settings WHERE id=1',
  )) as SettingsRow[]
  return rows[0]
}

function resolveEnvFallback(providerId: string): { clientId: string; clientSecret: string } | null {
  if (providerId === 'wechat_miniprogram') {
    const id = (process.env.WECHAT_MINI_PROGRAM_APP_ID || process.env.WECHAT_APP_ID || '').trim()
    const secret = (process.env.WECHAT_MINI_PROGRAM_APP_SECRET || process.env.WECHAT_APP_SECRET || '').trim()
    if (id && secret) return { clientId: id, clientSecret: secret }
  }
  return null
}

function validateSafeImageBytes(contentType: string, buf: Buffer): boolean {
  if (buf.length < 12 || buf.length > 5 * 1024 * 1024) return false
  if (contentType === 'image/png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
  }
  if (contentType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  }
  if (contentType === 'image/webp') {
    return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP'
  }
  return false
}

function validateIconUrl(url: string): boolean {
  if (!url) return true
  if (
    url.startsWith('/api/v1/admin/social-auth/brand-icons/') ||
    url.startsWith('/api/v1/client/auth/social/brand-icons/')
  ) {
    return /^\/api\/v1\/(?:admin\/social-auth|client\/auth\/social)\/brand-icons\/[a-f0-9]{24,64}\.(?:png|webp|jpg|jpeg)$/.test(
      url,
    )
  }
  return false
}

function buildProviderAdminView(meta: ProviderMeta, stored: StoredProviderConfig | undefined, origin: string) {
  const cfg: StoredProviderConfig = {
    enabled: false,
    clientId: '',
    clientSecretEnc: '',
    customRedirectUrl: '',
    scopes: [...meta.loginScopes],
    iconLightUrl: '',
    iconDarkUrl: '',
    ...(meta.isMiniProgramQr
      ? {
          qrPage: process.env.WECHAT_MINI_PROGRAM_QR_PAGE || 'pages/auth/login/index',
          qrEnvVersion: 'release' as const,
        }
      : {}),
    ...stored,
  }
  const envFallback = !cfg.clientId && !cfg.clientSecretEnc ? resolveEnvFallback(meta.id) : null
  const decryptedSecret = cfg.clientSecretEnc ? decryptProviderSecret(meta.id, cfg.clientSecretEnc) : ''
  const effectiveId = cfg.clientId || envFallback?.clientId || ''
  const effectiveSecret = decryptedSecret || envFallback?.clientSecret || ''
  const hasId = Boolean(effectiveId)
  const hasSecret = Boolean(effectiveSecret)
  const hasCredentials = hasId && hasSecret
  const effectiveEnabled = Boolean(cfg.enabled || (envFallback && meta.isMiniProgramQr && !stored?.updatedAt))

  let status: SocialAuthStatus = 'unconfigured'
  let statusLabel = '未配置'
  if (meta.unsupported) {
    status = 'unsupported'
    statusLabel = '暂未接入'
  } else if (!hasId && !hasSecret) {
    status = 'unconfigured'
    statusLabel = '未配置'
  } else if (!hasCredentials) {
    status = 'credentials_required'
    statusLabel = '待完善凭证'
  } else if (effectiveEnabled) {
    status = 'online'
    statusLabel = '已启用'
  } else {
    status = 'ready'
    statusLabel = '未启用'
  }

  const callbackUrl = cfg.customRedirectUrl.trim() || `${origin}${meta.defaultPath}`
  const maskedId = maskClientId(effectiveId)
  const maskedSec = maskSecret(effectiveSecret)

  return {
    id: meta.id,
    name: meta.name,
    platform: meta.platform,
    region: meta.region,
    icon: meta.icon,
    isMiniProgramQr: Boolean(meta.isMiniProgramQr),
    enabled: Boolean(!meta.unsupported && hasCredentials && effectiveEnabled),
    status,
    statusLabel,
    hasCredentials,
    usingEnvFallback: Boolean(envFallback),
    maskedClientId: maskedId,
    clientIdMasked: maskedId,
    maskedSecret: maskedSec,
    clientSecretMasked: maskedSec,
    callbackUrl,
    customRedirectUrl: cfg.customRedirectUrl || '',
    scopes: cfg.scopes?.length ? cfg.scopes : [...meta.loginScopes],
    requestUnionId: Boolean(cfg.requestUnionId),
    docUrl: meta.docUrl || '',
    iconLightUrl: cfg.iconLightUrl || '',
    iconDarkUrl: cfg.iconDarkUrl || '',
    qrPage: meta.isMiniProgramQr ? cfg.qrPage || 'pages/auth/login/index' : undefined,
    qrEnvVersion: meta.isMiniProgramQr ? cfg.qrEnvVersion || 'release' : undefined,
    verifiedLoginAt: cfg.verifiedLoginAt || null,
    updatedAt: cfg.updatedAt || null,
  }
}

function buildAdminSettingsView(row: SettingsRow, req: Request) {
  const origin = publicOrigin(req)
  const detected = detectRegion(req, row.default_fallback_region)
  const mainlandProviders = PROVIDER_LIST.filter((p) => p.region === 'cn').map((p) =>
    buildProviderAdminView(p, row.providers_json?.[p.id], origin),
  )
  const intlProviders = PROVIDER_LIST.filter((p) => p.region === 'intl').map((p) =>
    buildProviderAdminView(p, row.providers_json?.[p.id], origin),
  )
  const all = [...mainlandProviders, ...intlProviders]
  return {
    revision: row.revision,
    platformAvailable: row.platform_available,
    clientIp: detected.ip,
    detectedRegion: detected.region,
    detectedRegionLabel: detected.label,
    ipSourceHeader: detected.source,
    defaultFallbackRegion: row.default_fallback_region,
    mainlandProviders,
    intlProviders,
    providers: Object.fromEntries(all.map((p) => [p.id, p])),
    cnCount: mainlandProviders.length,
    intlCount: intlProviders.length,
    onlineCount: all.filter((p) => p.status === 'online').length,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : row.updated_at.toISOString(),
  }
}

@Controller('api/v1/admin/social-auth')
export class SocialAuthAdminController {
  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(V3_READER) private readonly v3: DataSource | null,
  ) {}

  @Get('settings')
  @RequirePermission('settings:edit', false)
  async getSettings(@Req() req: AdminRequest) {
    const row = await ensureSettingsRow(this.db)
    return buildAdminSettingsView(row, req)
  }

  @Put('settings')
  @RequirePermission('settings:edit', true)
  async updateSettings(@Req() req: AdminRequest, @Body() body: unknown) {
    const input = updateSettingsSchema.parse(body)
    const updatedRow = await this.db.transaction(async (tx) => {
      const rows = (await tx.query(
        'SELECT revision, platform_available, default_fallback_region, providers_json, policies_json, updated_at FROM social_auth_settings WHERE id=1 FOR UPDATE',
      )) as SettingsRow[]
      const current = rows[0] ?? (await ensureSettingsRow(this.db))
      if (current.revision !== input.revision) {
        throw new ConflictException('配置已被其他管理员修改，请刷新后重试')
      }

      const nextProviders: Record<string, StoredProviderConfig> = {
        ...defaultProviders(),
        ...(current.providers_json || {}),
      }
      const nowIso = new Date().toISOString()
      const touched: string[] = []

      if (input.providers) {
        for (const [providerId, patch] of Object.entries(input.providers)) {
          const meta = PROVIDER_MAP.get(providerId)
          if (!meta) throw new BadRequestException(`不支持的第三方登录渠道: ${providerId}`)
          if (meta.unsupported && (patch.enabled || patch.clientId || patch.clientSecret)) {
            throw new BadRequestException(`${meta.name} 暂未接入`)
          }
          const prev = nextProviders[providerId] ?? defaultProviders()[providerId]
          const next: StoredProviderConfig = { ...prev }
          let credentialsChanged = false

          if (patch.clientId !== undefined) {
            const trimmedId = patch.clientId.trim()
            if (trimmedId && !isMaskedPreview(trimmedId)) {
              if (providerId === 'qq' && !/^\d+$/.test(trimmedId)) {
                throw new BadRequestException('QQ App ID 必须是纯数字')
              }
              if (trimmedId !== prev.clientId) {
                next.clientId = trimmedId
                credentialsChanged = true
              }
            }
          }

          if (patch.clientSecret !== undefined) {
            const trimmedSecret = patch.clientSecret.trim()
            if (trimmedSecret && !isMaskedPreview(trimmedSecret)) {
              next.clientSecretEnc = encryptProviderSecret(providerId, trimmedSecret)
              credentialsChanged = true
            }
          }

          if (patch.customRedirectUrl !== undefined) {
            const trimmedUrl = patch.customRedirectUrl.trim()
            if (trimmedUrl && !/^https:\/\/[^\s]+$/i.test(trimmedUrl)) {
              throw new BadRequestException('自定义回调地址必须使用 HTTPS')
            }
            if (trimmedUrl !== (prev.customRedirectUrl || '')) {
              next.customRedirectUrl = trimmedUrl
              credentialsChanged = true
            }
          }

          if (patch.scopes !== undefined) {
            next.scopes = patch.scopes.length ? patch.scopes : [...meta.loginScopes]
          }
          if (patch.requestUnionId !== undefined) {
            if (providerId !== 'qq') {
              throw new BadRequestException('仅 QQ 登录支持 UnionID 配置')
            }
            next.requestUnionId = patch.requestUnionId
          }

          if (patch.iconLightUrl !== undefined) {
            const trimmedIcon = patch.iconLightUrl.trim()
            if (!validateIconUrl(trimmedIcon)) {
              throw new BadRequestException('亮色品牌图标地址无效')
            }
            next.iconLightUrl = trimmedIcon
          }

          if (patch.iconDarkUrl !== undefined) {
            const trimmedIcon = patch.iconDarkUrl.trim()
            if (!validateIconUrl(trimmedIcon)) {
              throw new BadRequestException('暗色品牌图标地址无效')
            }
            next.iconDarkUrl = trimmedIcon
          }

          if (meta.isMiniProgramQr) {
            if (patch.qrPage !== undefined) {
              const page = patch.qrPage.trim().replace(/^\/+/, '')
              if (page && !/^[A-Za-z0-9/_-]+$/.test(page)) {
                throw new BadRequestException('小程序页面路径格式无效')
              }
              next.qrPage = page || 'pages/auth/login/index'
            }
            if (patch.qrEnvVersion !== undefined) {
              next.qrEnvVersion = patch.qrEnvVersion
            }
          }

          const envFallback = !next.clientId && !next.clientSecretEnc ? resolveEnvFallback(providerId) : null
          const hasCreds = Boolean((next.clientId && next.clientSecretEnc) || envFallback)

          if (patch.enabled !== undefined) {
            if (patch.enabled && !hasCreds) {
              throw new BadRequestException(`请先完整配置 ${meta.name} 凭证后再启用`)
            }
            next.enabled = patch.enabled
          } else if (credentialsChanged && !prev.enabled) {
            next.enabled = false
          }

          if (credentialsChanged) {
            next.verifiedLoginAt = null
            next.authorizationNonce = randomBytes(8).toString('hex')
          }
          next.updatedAt = nowIso
          nextProviders[providerId] = next
          touched.push(providerId)
        }
      }

      const nextRevision = randomUUID()
      const nextPlatformAvailable = input.platformAvailable ?? current.platform_available
      const nextFallback = input.defaultFallbackRegion ?? current.default_fallback_region

      await tx.query(
        `UPDATE social_auth_settings
         SET revision=$1, platform_available=$2, default_fallback_region=$3, providers_json=$4::jsonb, updated_at=now(), updated_by=$5
         WHERE id=1`,
        [nextRevision, nextPlatformAvailable, nextFallback, JSON.stringify(nextProviders), req.admin.id],
      )

      await audit(tx, req, {
        module: 'social_auth',
        action: 'socialauth.settings.update',
        outcome: 'success',
        after: {
          revision: nextRevision,
          defaultFallbackRegion: nextFallback,
          platformAvailable: nextPlatformAvailable,
          touchedProviders: touched,
        },
      })

      const [saved] = (await tx.query(
        'SELECT revision, platform_available, default_fallback_region, providers_json, policies_json, updated_at FROM social_auth_settings WHERE id=1',
      )) as SettingsRow[]
      return saved
    })
    return buildAdminSettingsView(updatedRow, req)
  }

  @Post('test/:provider')
  @HttpCode(200)
  @RequirePermission('settings:edit', false)
  async testProvider(@Param('provider') providerId: string) {
    const meta = PROVIDER_MAP.get(providerId)
    if (!meta) throw new NotFoundException('未知的第三方登录渠道')
    const row = await ensureSettingsRow(this.db)
    const stored = row.providers_json?.[providerId]
    const envFallback = !stored?.clientId && !stored?.clientSecretEnc ? resolveEnvFallback(providerId) : null
    const clientId = stored?.clientId || envFallback?.clientId || ''
    const clientSecret =
      (stored?.clientSecretEnc ? decryptProviderSecret(providerId, stored.clientSecretEnc) : '') ||
      envFallback?.clientSecret ||
      ''

    if (meta.unsupported) {
      return {
        provider: providerId,
        revision: row.revision,
        status: 'error',
        latencyMs: 0,
        message: `${meta.name} 暂未接入`,
        testedAt: new Date().toISOString(),
      }
    }
    if (!clientId || !clientSecret) {
      return {
        provider: providerId,
        revision: row.revision,
        status: 'error',
        latencyMs: 0,
        message: `${meta.name} 尚未配置完整凭证`,
        testedAt: new Date().toISOString(),
      }
    }

    const started = Date.now()
    try {
      if (meta.isMiniProgramQr) {
        const res = await fetch('https://api.weixin.qq.com/cgi-bin/stable_token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            grant_type: 'client_credential',
            appid: clientId,
            secret: clientSecret,
            force_refresh: false,
          }),
          signal: AbortSignal.timeout(5000),
        })
        const latencyMs = Date.now() - started
        const payload = (await res.json().catch(() => ({}))) as {
          access_token?: string
          errcode?: number
          errmsg?: string
        }
        if (payload.access_token) {
          return {
            provider: providerId,
            revision: row.revision,
            status: 'reachable',
            latencyMs,
            message: '微信小程序凭据校验通过（已成功获取 stable_token）',
            testedAt: new Date().toISOString(),
          }
        }
        return {
          provider: providerId,
          revision: row.revision,
          status: 'error',
          latencyMs,
          message: `微信接口返回错误 (${payload.errcode ?? res.status}): ${payload.errmsg || '请核对 AppID/AppSecret 与服务器 IP 白名单'}`,
          testedAt: new Date().toISOString(),
        }
      }

      const res = await fetch(meta.probeUrl!, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      })
      const latencyMs = Date.now() - started
      const reachable = res.status >= 200 && res.status < 500
      const degraded = res.status === 403 || res.status === 405 || res.status === 429
      return {
        provider: providerId,
        revision: row.revision,
        status: degraded ? 'degraded' : reachable ? 'reachable' : 'error',
        latencyMs,
        message: degraded
          ? `上游端点可达但限制探测 (HTTP ${res.status})`
          : reachable
            ? `上游端点连通正常 (HTTP ${res.status})`
            : `上游端点返回异常状态 (HTTP ${res.status})`,
        testedAt: new Date().toISOString(),
      }
    } catch {
      return {
        provider: providerId,
        revision: row.revision,
        status: 'error',
        latencyMs: Date.now() - started,
        message: '连接上游授权端点超时或网络不可达',
        testedAt: new Date().toISOString(),
      }
    }
  }

  @Post('brand-icons')
  @HttpCode(200)
  @RequirePermission('settings:edit', true)
  async uploadBrandIcon(@Req() req: AdminRequest, @Body() body: unknown) {
    const input = uploadIconSchema.parse(body)
    const rawBase64 = input.dataBase64.replace(/^data:image\/[a-z]+;base64,/i, '')
    const buf = Buffer.from(rawBase64, 'base64')
    if (!validateSafeImageBytes(input.contentType, buf)) {
      throw new BadRequestException('图片格式无效或超过 5MB，请上传 PNG/WebP/JPG')
    }
    const ext = input.contentType === 'image/png' ? 'png' : input.contentType === 'image/webp' ? 'webp' : 'jpg'
    const digestHex = createHash('sha256').update(buf).digest('hex').slice(0, 32)
    const filename = `${digestHex}.${ext}`
    await this.db.query(
      `INSERT INTO social_auth_brand_icons(filename, content_type, data, uploaded_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (filename) DO NOTHING`,
      [filename, input.contentType, buf, req.admin.id],
    )
    await audit(this.db.manager, req, {
      module: 'social_auth',
      action: 'socialauth.brand_icon.upload',
      outcome: 'success',
      after: { filename, contentType: input.contentType, bytes: buf.length },
    })
    return {
      url: `/api/v1/client/auth/social/brand-icons/${filename}`,
      adminUrl: `/api/v1/admin/social-auth/brand-icons/${filename}`,
      filename,
    }
  }

  @Get('brand-icons/:filename')
  @RequirePermission('settings:edit', false)
  async getBrandIcon(@Param('filename') filename: string, @Res() res: Response) {
    if (!/^[a-f0-9]{24,64}\.(png|webp|jpg|jpeg)$/.test(filename)) {
      throw new NotFoundException('图标不存在')
    }
    const rows = (await this.db.query(
      'SELECT content_type, data FROM social_auth_brand_icons WHERE filename=$1',
      [filename],
    )) as { content_type: string; data: Buffer }[]
    if (!rows.length) throw new NotFoundException('图标不存在')
    res.set({
      'Content-Type': rows[0].content_type,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    })
    res.status(200).send(rows[0].data)
  }

  @Get('operations/overview')
  @RequirePermission('settings:edit', false)
  async getOperationsOverview() {
    const row = await ensureSettingsRow(this.db)
    const providerDistribution: Record<string, number> = {}
    const providerLoginCounts: Record<string, number> = {}
    const dailyActiveTrend: { date: string; count: number }[] = []
    let totalBindings = 0
    let totalLogins30d = 0

    if (this.v3) {
      const bindings = (await this.v3.query(
        `SELECT provider, count(*)::int AS cnt
         FROM public.user_identity_credentials
         WHERE revoked_at IS NULL AND provider <> 'phone'
         GROUP BY provider`,
      )) as { provider: string; cnt: number }[]
      for (const item of bindings) {
        const key = normalizeCredentialProvider(item.provider)
        providerDistribution[key] = (providerDistribution[key] || 0) + item.cnt
        totalBindings += item.cnt
      }

      const events = (await this.v3.query(
        `SELECT to_char(created_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS day,
                event_type,
                count(*)::int AS cnt
         FROM public.user_identity_events
         WHERE created_at >= now() - interval '30 days'
           AND (
            event_type IN ('wechat_login','wechat_qr_web_login','mobile_phone_login','google_login','apple_login','social_oauth_login')
             OR event_type LIKE 'social_oauth_login:%'
           )
         GROUP BY 1, 2
         ORDER BY 1 ASC`,
      )) as { day: string; event_type: string; cnt: number }[]
      const byDay = new Map<string, number>()
      for (const item of events) {
        byDay.set(item.day, (byDay.get(item.day) || 0) + item.cnt)
        totalLogins30d += item.cnt
        const pKey = item.event_type.startsWith('social_oauth_login:')
          ? item.event_type.slice('social_oauth_login:'.length)
          : item.event_type === 'wechat_qr_web_login' || item.event_type === 'wechat_login'
            ? 'wechat_miniprogram'
            : item.event_type === 'mobile_phone_login'
              ? 'phone'
              : item.event_type.replace(/_login$/, '')
        providerLoginCounts[pKey] = (providerLoginCounts[pKey] || 0) + item.cnt
      }
      for (const [date, count] of byDay.entries()) {
        dailyActiveTrend.push({ date, count })
      }
    }

    return {
      revision: row.revision,
      policies: { ...DEFAULT_POLICIES, ...(row.policies_json || {}) },
      providerDistribution,
      providerLoginCounts,
      totalBindings,
      dailyActiveTrend,
      totalLogins30d,
    }
  }

  @Put('operations/policies')
  @RequirePermission('settings:edit', true)
  async updatePolicies(@Req() req: AdminRequest, @Body() body: unknown) {
    const input = updatePoliciesSchema.parse(body)
    await this.db.transaction(async (tx) => {
      const [current] = (await tx.query(
        'SELECT revision FROM social_auth_settings WHERE id=1 FOR UPDATE',
      )) as { revision: string }[]
      if (!current || current.revision !== input.revision) {
        throw new ConflictException('策略已被其他管理员更新，请刷新后重试')
      }
      const nextRevision = randomUUID()
      const policies: OperationalPolicies = {
        autoDirectRegistration: input.autoDirectRegistration,
        mandatoryEmailOnboarding: input.mandatoryEmailOnboarding,
        signupBonusCredits: input.signupBonusCredits,
        orphanAccountSafety: input.orphanAccountSafety,
      }
      await tx.query(
        'UPDATE social_auth_settings SET revision=$1, policies_json=$2::jsonb, updated_at=now(), updated_by=$3 WHERE id=1',
        [nextRevision, JSON.stringify(policies), req.admin.id],
      )
      await audit(tx, req, {
        module: 'social_auth',
        action: 'socialauth.policies.update',
        outcome: 'success',
        after: policies,
      })
    })
    return this.getOperationsOverview()
  }

  @Get('operations/users')
  @RequirePermission('settings:edit', false)
  async searchUsers(@Query('q') q = '', @Query('limit') limitRaw = '20') {
    if (!this.v3) return []
    const limit = Math.min(Math.max(Number(limitRaw) || 20, 1), 50)
    const term = q.trim()
    const rows = (await this.v3.query(
      `SELECT u.id::text AS user_id,
              u.root_code,
              coalesce(p.full_name, p.nickname, '') AS full_name,
              coalesce(p.stage_name, '') AS stage_name,
              u.created_at,
              coalesce(
                (SELECT jsonb_agg(jsonb_build_object(
                  'id', c.provider || ':' || floor(extract(epoch from c.verified_at))::bigint::text,
                  'provider', c.provider,
                  'boundAt', c.verified_at
                ) ORDER BY c.verified_at DESC)
                FROM public.user_identity_credentials c
                WHERE c.user_id = u.id AND c.revoked_at IS NULL),
                '[]'::jsonb
              ) AS identities
       FROM public.users u
       LEFT JOIN public.user_profiles p ON p.user_id = u.id
       WHERE ($1 = '' OR u.root_code ILIKE $2 OR coalesce(p.full_name, p.nickname, '') ILIKE $2 OR coalesce(p.stage_name, '') ILIKE $2 OR u.id::text = $1)
       ORDER BY u.created_at DESC
       LIMIT $3`,
      [term, `%${term}%`, limit],
    )) as {
      user_id: string
      root_code: string
      full_name: string
      stage_name: string
      created_at: Date | string
      identities: { id: string; provider: string; boundAt: string }[]
    }[]
    return rows.map((item) => ({
      userId: item.user_id,
      username: item.root_code,
      displayName: [item.full_name, item.stage_name].filter(Boolean).join(' / ') || item.root_code,
      createdAt: typeof item.created_at === 'string' ? item.created_at : item.created_at.toISOString(),
      identities: (item.identities || []).map((id) => {
        const normalized = normalizeCredentialProvider(id.provider)
        return {
          id: id.id,
          provider: normalized,
          providerName: PROVIDER_MAP.get(normalized)?.name || id.provider,
          boundAt: id.boundAt,
          available: true,
        }
      }),
    }))
  }

  @Get('operations/logs')
  @RequirePermission('settings:edit', false)
  async getLoginLogs(@Query('limit') limitRaw = '50') {
    if (!this.v3) return []
    const limit = Math.min(Math.max(Number(limitRaw) || 50, 1), 100)
    const rows = (await this.v3.query(
      `SELECT e.id::text,
              e.user_id::text,
              u.root_code,
              e.event_type,
              e.request_id::text,
              e.created_at
       FROM public.user_identity_events e
       JOIN public.users u ON u.id = e.user_id
      WHERE (
        e.event_type IN ('wechat_login','wechat_qr_web_login','wechat_qr_confirmed','mobile_phone_login','google_login','apple_login','social_oauth_login','inactive_login_denied')
        OR e.event_type LIKE 'social_oauth_login:%'
      )
       ORDER BY e.created_at DESC
       LIMIT $1`,
      [limit],
    )) as {
      id: string
      user_id: string
      root_code: string
      event_type: string
      request_id: string
      created_at: Date | string
    }[]
    return rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      username: row.root_code,
      method: row.event_type,
      result: row.event_type === 'inactive_login_denied' ? 'denied' : 'success',
      requestId: row.request_id,
      createdAt: typeof row.created_at === 'string' ? row.created_at : row.created_at.toISOString(),
    }))
  }
}

function normalizeCredentialProvider(provider: string): string {
  if (provider === 'wechat_openid' || provider === 'wechat_unionid') return 'wechat_miniprogram'
  if (provider === 'qq_unionid') return 'qq'
  if (provider.endsWith('_subject')) return provider.slice(0, -'_subject'.length)
  return provider
}

function verifyInternalToken(req: Request): boolean {
  const expected = (process.env.SOCIAL_AUTH_INTERNAL_TOKEN || '').trim()
  const provided = String(req.headers['x-internal-token'] || '').trim()
  if (!expected || !provided) return false
  const expectedBuf = Buffer.from(expected, 'utf8')
  const providedBuf = Buffer.from(provided, 'utf8')
  return expectedBuf.length === providedBuf.length && timingSafeEqual(expectedBuf, providedBuf)
}

export function mountInternalSocialAuthRoutes(app: INestApplication, db: DataSource) {
  const expressApp = app.getHttpAdapter().getInstance()
  expressApp.get('/api/v1/internal/social-auth/runtime', async (req: Request, res: Response) => {
    if (!verifyInternalToken(req)) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'internal token required' } })
      return
    }
    try {
      const row = await ensureSettingsRow(db)
      const origin = publicOrigin(req)
      const providers: Record<
        string,
        {
          id: string
          name: string
          platform: string
          region: SocialAuthRegion
          icon: string
          enabled: boolean
          clientId: string
          clientSecret: string
          callbackUrl: string
          scopes: string[]
          requestUnionId?: boolean
          iconLightUrl: string
          iconDarkUrl: string
          qrPage?: string
          qrEnvVersion?: 'release' | 'trial' | 'develop'
          authorizationNonce: string
        }
      > = {}
      for (const meta of PROVIDER_LIST) {
        const stored = row.providers_json?.[meta.id]
        const envFallback = !stored?.clientId && !stored?.clientSecretEnc ? resolveEnvFallback(meta.id) : null
        const clientId = stored?.clientId || envFallback?.clientId || ''
        const clientSecret =
          (stored?.clientSecretEnc ? decryptProviderSecret(meta.id, stored.clientSecretEnc) : '') ||
          envFallback?.clientSecret ||
          ''
        const hasCreds = Boolean(clientId && clientSecret)
        const enabled =
          !meta.unsupported &&
          hasCreds &&
          Boolean(stored?.enabled || (envFallback && meta.isMiniProgramQr && !stored?.updatedAt))
        providers[meta.id] = {
          id: meta.id,
          name: meta.name,
          platform: meta.platform,
          region: meta.region,
          icon: meta.icon,
          enabled,
          clientId,
          clientSecret,
          callbackUrl: stored?.customRedirectUrl?.trim() || `${origin}${meta.defaultPath}`,
          scopes: stored?.scopes?.length ? stored.scopes : [...meta.loginScopes],
          requestUnionId: Boolean(stored?.requestUnionId),
          iconLightUrl: stored?.iconLightUrl || '',
          iconDarkUrl: stored?.iconDarkUrl || '',
          qrPage: meta.isMiniProgramQr ? stored?.qrPage || 'pages/auth/login/index' : undefined,
          qrEnvVersion: meta.isMiniProgramQr ? stored?.qrEnvVersion || 'release' : undefined,
          authorizationNonce: stored?.authorizationNonce || row.revision,
        }
      }
      res.set('Cache-Control', 'no-store')
      res.status(200).json({
        revision: row.revision,
        platformAvailable: row.platform_available,
        defaultFallbackRegion: row.default_fallback_region,
        policies: { ...DEFAULT_POLICIES, ...(row.policies_json || {}) },
        providers,
      })
    } catch {
      res.status(503).json({ error: { code: 'UNAVAILABLE', message: 'social auth runtime unavailable' } })
    }
  })

  expressApp.post('/api/v1/internal/social-auth/verified', async (req: Request, res: Response) => {
    if (!verifyInternalToken(req)) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'internal token required' } })
      return
    }
    let parsedBody = req.body as { provider?: string } | undefined
    if (!parsedBody || typeof parsedBody !== 'object') {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      try {
        parsedBody = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { provider?: string }
      } catch {
        parsedBody = undefined
      }
    }
    const providerId = String(parsedBody?.provider || '').trim()
    if (!PROVIDER_MAP.has(providerId)) {
      res.status(400).json({ error: { code: 'INVALID_PROVIDER', message: 'unknown provider' } })
      return
    }
    try {
      await db.transaction(async (tx) => {
        const [row] = (await tx.query(
          'SELECT providers_json FROM social_auth_settings WHERE id=1 FOR UPDATE',
        )) as { providers_json: Record<string, StoredProviderConfig> }[]
        if (!row) return
        const providers = { ...defaultProviders(), ...(row.providers_json || {}) }
        if (providers[providerId]) {
          providers[providerId] = {
            ...providers[providerId],
            verifiedLoginAt: new Date().toISOString(),
          }
          await tx.query('UPDATE social_auth_settings SET providers_json=$1::jsonb WHERE id=1', [
            JSON.stringify(providers),
          ])
        }
      })
      res.status(200).json({ ok: true })
    } catch {
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'failed to record verification' } })
    }
  })

  expressApp.get('/api/v1/internal/social-auth/brand-icons/:filename', async (req: Request, res: Response) => {
    if (!verifyInternalToken(req)) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'internal token required' } })
      return
    }
    const filename = String(req.params.filename || '')
    if (!/^[a-f0-9]{24,64}\.(png|webp|jpg|jpeg)$/.test(filename)) {
      res.status(404).end()
      return
    }
    const rows = (await db.query(
      'SELECT content_type, data FROM social_auth_brand_icons WHERE filename=$1',
      [filename],
    )) as { content_type: string; data: Buffer }[]
    if (!rows.length) {
      res.status(404).end()
      return
    }
    res.set({
      'Content-Type': rows[0].content_type,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    })
    res.status(200).send(rows[0].data)
  })
}
