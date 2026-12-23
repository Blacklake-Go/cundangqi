import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Put,
  Req,
  ServiceUnavailableException,
  type INestApplication,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { DataSource } from 'typeorm'
import { z } from 'zod'
import { audit, RequirePermission, type AdminRequest } from './security'

const opaqueOptional = z.string().trim().max(4096).optional()
const singleLineOptional = z
  .string()
  .trim()
  .max(256)
  .refine((v) => !/[\r\n\0]/.test(v), '不能包含换行符')
  .optional()
const codeKeySchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/, '变量名须以字母开头，仅含字母、数字或下划线')

const updateSmsSchema = z
  .object({
    enabled: z.boolean(),
    accessKeyId: opaqueOptional,
    secretAccessKey: opaqueOptional,
    sessionToken: opaqueOptional,
    clearSessionToken: z.boolean().optional(),
    smsAccount: singleLineOptional,
    templateCodeKey: codeKeySchema.default('code'),
    cnSign: singleLineOptional,
    cnLoginTemplateId: singleLineOptional,
    cnFirstLoginTemplateId: singleLineOptional,
    cnChangeCurrentTemplateId: singleLineOptional,
    cnChangeNewTemplateId: singleLineOptional,
    cnLinkTemplateId: singleLineOptional,
    cnUnlinkTemplateId: singleLineOptional,
    cnMergeTemplateId: singleLineOptional,
    intlSign: singleLineOptional,
    intlLoginTemplateId: singleLineOptional,
    intlFirstLoginTemplateId: singleLineOptional,
    intlChangeCurrentTemplateId: singleLineOptional,
    intlChangeNewTemplateId: singleLineOptional,
    intlLinkTemplateId: singleLineOptional,
    intlUnlinkTemplateId: singleLineOptional,
    intlMergeTemplateId: singleLineOptional,
  })
  .strict()

const internalStatusSchema = z
  .object({
    ok: z.boolean(),
    message: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .refine((v) => !/[\r\n\0]/.test(v)),
  })
  .strict()

interface StoredSmsRow {
  enabled: boolean
  provider: 'volcengine'
  encrypted_access_key_id: string | null
  access_key_id_hint: string | null
  encrypted_secret_access_key: string | null
  encrypted_session_token: string | null
  sms_account: string | null
  template_code_key: string
  cn_sign: string | null
  cn_login_template_id: string | null
  cn_first_login_template_id: string | null
  cn_change_current_template_id: string | null
  cn_change_new_template_id: string | null
  cn_link_template_id: string | null
  cn_unlink_template_id: string | null
  cn_merge_template_id: string | null
  intl_sign: string | null
  intl_login_template_id: string | null
  intl_first_login_template_id: string | null
  intl_change_current_template_id: string | null
  intl_change_new_template_id: string | null
  intl_link_template_id: string | null
  intl_unlink_template_id: string | null
  intl_merge_template_id: string | null
  last_verified_at: Date | string | null
  last_send_status: 'ok' | 'error' | null
  last_send_message: string | null
  updated_at: Date | string | null
}

interface AuditRow {
  id: string
  action: string
  actor_name: string | null
  created_at: Date | string
  after_diff: Record<string, unknown> | null
}

function encryptionKey(): Buffer {
  const hex = process.env.ADMIN_MFA_KEY?.trim() ?? ''
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    throw new ServiceUnavailableException('管理员加密密钥未配置')
  }
  return Buffer.from(hex, 'hex')
}

function encryptSmsField(field: string, plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  cipher.setAAD(Buffer.from('admin-sms:' + field))
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
}

function decryptSmsField(field: string, encoded: string | null | undefined): string {
  if (!encoded) return ''
  try {
    const raw = Buffer.from(encoded, 'base64')
    if (raw.length < 29) return ''
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), raw.subarray(0, 12))
    decipher.setAAD(Buffer.from('admin-sms:' + field))
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return ''
  }
}

function maskHint(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed.length <= 4) return '****'
  return '****' + trimmed.slice(-4)
}

function cleanText(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim()
  return trimmed ? trimmed : null
}

function assertNoWhitespace(fieldLabel: string, value: string) {
  if (/\s/.test(value) || /\0/.test(value)) {
    throw new BadRequestException(`${fieldLabel} 不能包含空格或换行符`)
  }
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null
  return typeof value === 'string' ? value : value.toISOString()
}

function verifyInternalToken(req: Request): boolean {
  const expected = (process.env.SOCIAL_AUTH_INTERNAL_TOKEN || '').trim()
  const provided = String(req.headers['x-internal-token'] || '').trim()
  if (!expected || !provided) return false
  const expectedBuf = Buffer.from(expected, 'utf8')
  const providedBuf = Buffer.from(provided, 'utf8')
  return expectedBuf.length === providedBuf.length && timingSafeEqual(expectedBuf, providedBuf)
}

function envFallbackRuntime() {
  if (process.env.MOBILE_SMS_PROVIDER !== 'volcengine') return null
  const accessKeyId = cleanText(process.env.MOBILE_SMS_VOLCENGINE_ACCESS_KEY_ID)
  const secretKey = cleanText(process.env.MOBILE_SMS_VOLCENGINE_SECRET_ACCESS_KEY)
  const sessionToken = cleanText(process.env.MOBILE_SMS_VOLCENGINE_SESSION_TOKEN)
  const account = cleanText(process.env.MOBILE_SMS_VOLCENGINE_SMS_ACCOUNT)
  const codeKey = cleanText(process.env.MOBILE_SMS_VOLCENGINE_TEMPLATE_CODE_KEY) || 'code'
  const cnSign = cleanText(process.env.MOBILE_SMS_VOLCENGINE_CN_SIGN)
  const cnLogin = cleanText(process.env.MOBILE_SMS_VOLCENGINE_CN_LOGIN_TEMPLATE_ID)
  const intlSign = cleanText(process.env.MOBILE_SMS_VOLCENGINE_INTL_SIGN)
  const intlLogin = cleanText(process.env.MOBILE_SMS_VOLCENGINE_INTL_LOGIN_TEMPLATE_ID)
  const cnReady = Boolean(accessKeyId && secretKey && account && cnSign && cnLogin)
  const intlReady = Boolean(accessKeyId && secretKey && account && intlSign && intlLogin)
  if (!cnReady && !intlReady) return null
  return {
    accessKeyId: accessKeyId!,
    secretKey: secretKey!,
    sessionToken,
    account: account!,
    codeKey,
    cn: {
      sign: cnSign,
      templates: {
        login: cnLogin,
        first_login: cleanText(process.env.MOBILE_SMS_VOLCENGINE_CN_FIRST_LOGIN_TEMPLATE_ID),
        change_current: cleanText(process.env.MOBILE_SMS_VOLCENGINE_CN_CHANGE_CURRENT_TEMPLATE_ID),
        change_new: cleanText(process.env.MOBILE_SMS_VOLCENGINE_CN_CHANGE_NEW_TEMPLATE_ID),
        link: cleanText(process.env.MOBILE_SMS_VOLCENGINE_CN_LINK_TEMPLATE_ID),
        unlink: cleanText(process.env.MOBILE_SMS_VOLCENGINE_CN_UNLINK_TEMPLATE_ID),
        merge: cleanText(process.env.MOBILE_SMS_VOLCENGINE_CN_MERGE_TEMPLATE_ID),
      },
    },
    intl: {
      sign: intlSign,
      templates: {
        login: intlLogin,
        first_login: cleanText(process.env.MOBILE_SMS_VOLCENGINE_INTL_FIRST_LOGIN_TEMPLATE_ID),
        change_current: cleanText(process.env.MOBILE_SMS_VOLCENGINE_INTL_CHANGE_CURRENT_TEMPLATE_ID),
        change_new: cleanText(process.env.MOBILE_SMS_VOLCENGINE_INTL_CHANGE_NEW_TEMPLATE_ID),
        link: cleanText(process.env.MOBILE_SMS_VOLCENGINE_INTL_LINK_TEMPLATE_ID),
        unlink: cleanText(process.env.MOBILE_SMS_VOLCENGINE_INTL_UNLINK_TEMPLATE_ID),
        merge: cleanText(process.env.MOBILE_SMS_VOLCENGINE_INTL_MERGE_TEMPLATE_ID),
      },
    },
    regions: [
      ...(cnReady ? ['+86'] : []),
      ...(intlReady ? ['+852', '+853', '+886', '+1'] : []),
    ],
  }
}

async function readStoredSmsRow(db: DataSource): Promise<StoredSmsRow | null> {
  const [row] = (await db.query('SELECT * FROM admin_sms_settings WHERE id = 1')) as StoredSmsRow[]
  return row ?? null
}

async function buildSmsView(db: DataSource) {
  const stored = await readStoredSmsRow(db)
  const envFallback = !stored ? envFallbackRuntime() : null
  const auditRows = (await db.query(
    `SELECT e.id, e.action, u.name AS actor_name, e.created_at, e.after_diff
     FROM admin_audit_events e
     LEFT JOIN admin_users u ON u.id = e.actor_admin_id
     WHERE e.module = 'sms'
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT 10`,
  )) as AuditRow[]

  const recentAudit = auditRows.map((row) => ({
    id: row.id,
    action: row.action,
    actorName: row.actor_name || '系统管理员',
    createdAt: toIso(row.created_at),
    summary: row.after_diff ?? {},
  }))

  if (stored) {
    const hasAccessKeyId = Boolean(stored.encrypted_access_key_id)
    const hasSecretAccessKey = Boolean(stored.encrypted_secret_access_key)
    const hasSessionToken = Boolean(stored.encrypted_session_token)
    const hasCreds = Boolean(hasAccessKeyId && hasSecretAccessKey && stored.sms_account && stored.template_code_key)
    const cnReady = Boolean(hasCreds && stored.cn_sign && stored.cn_login_template_id)
    const intlReady = Boolean(hasCreds && stored.intl_sign && stored.intl_login_template_id)
    return {
      source: 'database' as const,
      enabled: stored.enabled,
      provider: stored.provider,
      hasAccessKeyId,
      accessKeyIdHint: stored.access_key_id_hint ?? '',
      hasSecretAccessKey,
      hasSessionToken,
      smsAccount: stored.sms_account ?? '',
      templateCodeKey: stored.template_code_key || 'code',
      cnSign: stored.cn_sign ?? '',
      cnLoginTemplateId: stored.cn_login_template_id ?? '',
      cnFirstLoginTemplateId: stored.cn_first_login_template_id ?? '',
      cnChangeCurrentTemplateId: stored.cn_change_current_template_id ?? '',
      cnChangeNewTemplateId: stored.cn_change_new_template_id ?? '',
      cnLinkTemplateId: stored.cn_link_template_id ?? '',
      cnUnlinkTemplateId: stored.cn_unlink_template_id ?? '',
      cnMergeTemplateId: stored.cn_merge_template_id ?? '',
      intlSign: stored.intl_sign ?? '',
      intlLoginTemplateId: stored.intl_login_template_id ?? '',
      intlFirstLoginTemplateId: stored.intl_first_login_template_id ?? '',
      intlChangeCurrentTemplateId: stored.intl_change_current_template_id ?? '',
      intlChangeNewTemplateId: stored.intl_change_new_template_id ?? '',
      intlLinkTemplateId: stored.intl_link_template_id ?? '',
      intlUnlinkTemplateId: stored.intl_unlink_template_id ?? '',
      intlMergeTemplateId: stored.intl_merge_template_id ?? '',
      cnReady,
      intlReady,
      regions: stored.enabled
        ? [...(cnReady ? ['+86'] : []), ...(intlReady ? ['+852', '+853', '+886', '+1'] : [])]
        : [],
      lastVerifiedAt: toIso(stored.last_verified_at),
      lastSendStatus: stored.last_send_status,
      lastSendMessage: stored.last_send_message,
      updatedAt: toIso(stored.updated_at),
      recentAudit,
    }
  }

  if (envFallback) {
    const cnReady = Boolean(envFallback.cn.sign && envFallback.cn.templates.login)
    const intlReady = Boolean(envFallback.intl.sign && envFallback.intl.templates.login)
    return {
      source: 'env' as const,
      enabled: true,
      provider: 'volcengine' as const,
      hasAccessKeyId: true,
      accessKeyIdHint: maskHint(envFallback.accessKeyId),
      hasSecretAccessKey: true,
      hasSessionToken: Boolean(envFallback.sessionToken),
      smsAccount: envFallback.account,
      templateCodeKey: envFallback.codeKey,
      cnSign: envFallback.cn.sign ?? '',
      cnLoginTemplateId: envFallback.cn.templates.login ?? '',
      cnFirstLoginTemplateId: envFallback.cn.templates.first_login ?? '',
      cnChangeCurrentTemplateId: envFallback.cn.templates.change_current ?? '',
      cnChangeNewTemplateId: envFallback.cn.templates.change_new ?? '',
      cnLinkTemplateId: envFallback.cn.templates.link ?? '',
      cnUnlinkTemplateId: envFallback.cn.templates.unlink ?? '',
      cnMergeTemplateId: envFallback.cn.templates.merge ?? '',
      intlSign: envFallback.intl.sign ?? '',
      intlLoginTemplateId: envFallback.intl.templates.login ?? '',
      intlFirstLoginTemplateId: envFallback.intl.templates.first_login ?? '',
      intlChangeCurrentTemplateId: envFallback.intl.templates.change_current ?? '',
      intlChangeNewTemplateId: envFallback.intl.templates.change_new ?? '',
      intlLinkTemplateId: envFallback.intl.templates.link ?? '',
      intlUnlinkTemplateId: envFallback.intl.templates.unlink ?? '',
      intlMergeTemplateId: envFallback.intl.templates.merge ?? '',
      cnReady,
      intlReady,
      regions: envFallback.regions,
      lastVerifiedAt: null,
      lastSendStatus: null,
      lastSendMessage: null,
      updatedAt: null,
      recentAudit,
    }
  }

  return {
    source: 'unconfigured' as const,
    enabled: false,
    provider: 'volcengine' as const,
    hasAccessKeyId: false,
    accessKeyIdHint: '',
    hasSecretAccessKey: false,
    hasSessionToken: false,
    smsAccount: '',
    templateCodeKey: 'code',
    cnSign: '',
    cnLoginTemplateId: '',
    cnFirstLoginTemplateId: '',
    cnChangeCurrentTemplateId: '',
    cnChangeNewTemplateId: '',
    cnLinkTemplateId: '',
    cnUnlinkTemplateId: '',
    cnMergeTemplateId: '',
    intlSign: '',
    intlLoginTemplateId: '',
    intlFirstLoginTemplateId: '',
    intlChangeCurrentTemplateId: '',
    intlChangeNewTemplateId: '',
    intlLinkTemplateId: '',
    intlUnlinkTemplateId: '',
    intlMergeTemplateId: '',
    cnReady: false,
    intlReady: false,
    regions: [],
    lastVerifiedAt: null,
    lastSendStatus: null,
    lastSendMessage: null,
    updatedAt: null,
    recentAudit,
  }
}

@Controller('api/v1/admin/sms')
export class SmsAdminController {
  constructor(@Inject(DataSource) private readonly db: DataSource) {}

  @Get('settings')
  @RequirePermission('settings:edit', false)
  async getSettings() {
    return buildSmsView(this.db)
  }

  @Put('settings')
  @RequirePermission('settings:edit', true)
  async updateSettings(@Req() req: AdminRequest, @Body() body: unknown) {
    const input = updateSmsSchema.parse(body)
    const existing = await readStoredSmsRow(this.db)

    const rawAk = (input.accessKeyId ?? '').trim()
    const rawSk = (input.secretAccessKey ?? '').trim()
    const rawToken = (input.sessionToken ?? '').trim()
    if (rawAk) assertNoWhitespace('AccessKey ID', rawAk)
    if (rawSk) assertNoWhitespace('Secret Access Key', rawSk)
    if (rawToken) assertNoWhitespace('Session Token', rawToken)

    const encryptedAk = rawAk
      ? encryptSmsField('accessKeyId', rawAk)
      : (existing?.encrypted_access_key_id ?? null)
    const akHint = rawAk ? maskHint(rawAk) : (existing?.access_key_id_hint ?? null)
    const encryptedSk = rawSk
      ? encryptSmsField('secretAccessKey', rawSk)
      : (existing?.encrypted_secret_access_key ?? null)
    const encryptedToken = input.clearSessionToken
      ? null
      : rawToken
        ? encryptSmsField('sessionToken', rawToken)
        : (existing?.encrypted_session_token ?? null)

    const smsAccount = cleanText(input.smsAccount)
    const cnSign = cleanText(input.cnSign)
    const cnLogin = cleanText(input.cnLoginTemplateId)
    const intlSign = cleanText(input.intlSign)
    const intlLogin = cleanText(input.intlLoginTemplateId)
    const hasCreds = Boolean(encryptedAk && encryptedSk && smsAccount && input.templateCodeKey)
    const cnReady = Boolean(hasCreds && cnSign && cnLogin)
    const intlReady = Boolean(hasCreds && intlSign && intlLogin)

    if (input.enabled && !cnReady && !intlReady) {
      throw new BadRequestException(
        '启用短信服务前，请至少完整填写 AccessKey ID、Secret Access Key、消息组 ID、验证码变量名、国内签名和国内登录模板 ID',
      )
    }

    await this.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO admin_sms_settings (
           id, enabled, provider,
           encrypted_access_key_id, access_key_id_hint, encrypted_secret_access_key, encrypted_session_token,
           sms_account, template_code_key,
           cn_sign, cn_login_template_id, cn_first_login_template_id,
           cn_change_current_template_id, cn_change_new_template_id,
           cn_link_template_id, cn_unlink_template_id, cn_merge_template_id,
           intl_sign, intl_login_template_id, intl_first_login_template_id,
           intl_change_current_template_id, intl_change_new_template_id,
           intl_link_template_id, intl_unlink_template_id, intl_merge_template_id,
           updated_at, updated_by
         ) VALUES (
           1, $1, 'volcengine',
           $2, $3, $4, $5,
           $6, $7,
           $8, $9, $10,
           $11, $12,
           $13, $14, $15,
           $16, $17, $18,
           $19, $20,
           $21, $22, $23,
           now(), $24
         )
         ON CONFLICT (id) DO UPDATE SET
           enabled = EXCLUDED.enabled,
           provider = EXCLUDED.provider,
           encrypted_access_key_id = EXCLUDED.encrypted_access_key_id,
           access_key_id_hint = EXCLUDED.access_key_id_hint,
           encrypted_secret_access_key = EXCLUDED.encrypted_secret_access_key,
           encrypted_session_token = EXCLUDED.encrypted_session_token,
           sms_account = EXCLUDED.sms_account,
           template_code_key = EXCLUDED.template_code_key,
           cn_sign = EXCLUDED.cn_sign,
           cn_login_template_id = EXCLUDED.cn_login_template_id,
           cn_first_login_template_id = EXCLUDED.cn_first_login_template_id,
           cn_change_current_template_id = EXCLUDED.cn_change_current_template_id,
           cn_change_new_template_id = EXCLUDED.cn_change_new_template_id,
           cn_link_template_id = EXCLUDED.cn_link_template_id,
           cn_unlink_template_id = EXCLUDED.cn_unlink_template_id,
           cn_merge_template_id = EXCLUDED.cn_merge_template_id,
           intl_sign = EXCLUDED.intl_sign,
           intl_login_template_id = EXCLUDED.intl_login_template_id,
           intl_first_login_template_id = EXCLUDED.intl_first_login_template_id,
           intl_change_current_template_id = EXCLUDED.intl_change_current_template_id,
           intl_change_new_template_id = EXCLUDED.intl_change_new_template_id,
           intl_link_template_id = EXCLUDED.intl_link_template_id,
           intl_unlink_template_id = EXCLUDED.intl_unlink_template_id,
           intl_merge_template_id = EXCLUDED.intl_merge_template_id,
           updated_at = now(),
           updated_by = EXCLUDED.updated_by`,
        [
          input.enabled,
          encryptedAk,
          akHint,
          encryptedSk,
          encryptedToken,
          smsAccount,
          input.templateCodeKey,
          cnSign,
          cnLogin,
          cleanText(input.cnFirstLoginTemplateId),
          cleanText(input.cnChangeCurrentTemplateId),
          cleanText(input.cnChangeNewTemplateId),
          cleanText(input.cnLinkTemplateId),
          cleanText(input.cnUnlinkTemplateId),
          cleanText(input.cnMergeTemplateId),
          intlSign,
          intlLogin,
          cleanText(input.intlFirstLoginTemplateId),
          cleanText(input.intlChangeCurrentTemplateId),
          cleanText(input.intlChangeNewTemplateId),
          cleanText(input.intlLinkTemplateId),
          cleanText(input.intlUnlinkTemplateId),
          cleanText(input.intlMergeTemplateId),
          req.admin?.id ?? null,
        ],
      )
      await audit(tx, req, {
        module: 'sms',
        action: 'sms.settings.update',
        resourceType: 'admin_sms_settings',
        resourceId: '1',
        after: {
          enabled: input.enabled,
          provider: 'volcengine',
          smsAccount,
          templateCodeKey: input.templateCodeKey,
          cnReady,
          intlReady,
          credentialsRotated: Boolean(rawAk || rawSk || rawToken || input.clearSessionToken),
        },
      })
    })

    return buildSmsView(this.db)
  }
}

export function mountInternalSmsRoutes(app: INestApplication, db: DataSource) {
  const expressApp = app.getHttpAdapter().getInstance()

  expressApp.get('/api/v1/internal/sms/runtime', async (req: Request, res: Response) => {
    if (!verifyInternalToken(req)) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'internal token required' } })
      return
    }
    try {
      res.set('Cache-Control', 'no-store')
      const stored = await readStoredSmsRow(db)
      if (stored) {
        if (!stored.enabled) {
          res.status(200).json({
            source: 'database',
            enabled: false,
            provider: null,
            regions: [],
            config: null,
          })
          return
        }
        const accessKeyId = decryptSmsField('accessKeyId', stored.encrypted_access_key_id)
        const secretKey = decryptSmsField('secretAccessKey', stored.encrypted_secret_access_key)
        const sessionToken = cleanText(decryptSmsField('sessionToken', stored.encrypted_session_token))
        const account = cleanText(stored.sms_account)
        const codeKey = cleanText(stored.template_code_key) || 'code'
        const cnReady = Boolean(accessKeyId && secretKey && account && stored.cn_sign && stored.cn_login_template_id)
        const intlReady = Boolean(
          accessKeyId && secretKey && account && stored.intl_sign && stored.intl_login_template_id,
        )
        if (!cnReady && !intlReady) {
          res.status(200).json({
            source: 'database',
            enabled: false,
            provider: null,
            regions: [],
            config: null,
          })
          return
        }
        res.status(200).json({
          source: 'database',
          enabled: true,
          provider: stored.provider,
          regions: [
            ...(cnReady ? ['+86'] : []),
            ...(intlReady ? ['+852', '+853', '+886', '+1'] : []),
          ],
          config: {
            accessKeyId,
            secretKey,
            sessionToken,
            account,
            codeKey,
            cn: {
              sign: cleanText(stored.cn_sign),
              templates: {
                login: cleanText(stored.cn_login_template_id),
                first_login: cleanText(stored.cn_first_login_template_id),
                change_current: cleanText(stored.cn_change_current_template_id),
                change_new: cleanText(stored.cn_change_new_template_id),
                link: cleanText(stored.cn_link_template_id),
                unlink: cleanText(stored.cn_unlink_template_id),
                merge: cleanText(stored.cn_merge_template_id),
              },
            },
            intl: {
              sign: cleanText(stored.intl_sign),
              templates: {
                login: cleanText(stored.intl_login_template_id),
                first_login: cleanText(stored.intl_first_login_template_id),
                change_current: cleanText(stored.intl_change_current_template_id),
                change_new: cleanText(stored.intl_change_new_template_id),
                link: cleanText(stored.intl_link_template_id),
                unlink: cleanText(stored.intl_unlink_template_id),
                merge: cleanText(stored.intl_merge_template_id),
              },
            },
          },
        })
        return
      }

      const fallback = envFallbackRuntime()
      if (!fallback) {
        res.status(200).json({
          source: 'unconfigured',
          enabled: false,
          provider: null,
          regions: [],
          config: null,
        })
        return
      }
      res.status(200).json({
        source: 'env',
        enabled: true,
        provider: 'volcengine',
        regions: fallback.regions,
        config: {
          accessKeyId: fallback.accessKeyId,
          secretKey: fallback.secretKey,
          sessionToken: fallback.sessionToken,
          account: fallback.account,
          codeKey: fallback.codeKey,
          cn: fallback.cn,
          intl: fallback.intl,
        },
      })
    } catch {
      res.status(503).json({ error: { code: 'UNAVAILABLE', message: 'sms runtime unavailable' } })
    }
  })

  expressApp.post('/api/v1/internal/sms/status', async (req: Request, res: Response) => {
    if (!verifyInternalToken(req)) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'internal token required' } })
      return
    }
    try {
      let rawBody: unknown = req.body
      if (!rawBody || typeof rawBody !== 'object') {
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          size += buf.length
          if (size > 4096) {
            res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'payload too large' } })
            return
          }
          chunks.push(buf)
        }
        try {
          rawBody = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          rawBody = undefined
        }
      }
      const parsed = internalStatusSchema.safeParse(rawBody)
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'invalid status payload' } })
        return
      }
      await db.query(
        parsed.data.ok
          ? `UPDATE admin_sms_settings
             SET last_verified_at = now(), last_send_status = 'ok', last_send_message = $1
             WHERE id = 1`
          : `UPDATE admin_sms_settings
             SET last_send_status = 'error', last_send_message = $1
             WHERE id = 1`,
        [parsed.data.message],
      )
      res.status(200).json({ ok: true })
    } catch {
      res.status(503).json({ error: { code: 'UNAVAILABLE', message: 'sms status unavailable' } })
    }
  })
}
