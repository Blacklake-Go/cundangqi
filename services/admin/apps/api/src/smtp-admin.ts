import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Put,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common'
import { DataSource } from 'typeorm'
import { z } from 'zod'
import { emailSchema } from '@cundangqi/contracts'
import {
  audit,
  decryptSmtpPassword,
  encryptSmtpPassword,
  readSmtpConfig,
  readStoredSmtpRow,
  RequirePermission,
  resolveRuntimeSmtpConfig,
  sendSmtpMail,
  verifySmtpConnection,
  type AdminRequest,
  type SmtpConfig,
  type SmtpEncryption,
} from './security'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])
const singleLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !/[\r\n\0]/.test(v), '不能包含换行符')

const updateSmtpSchema = z
  .object({
    enabled: z.boolean(),
    host: singleLine(253),
    port: z.coerce.number().int().min(1).max(65535),
    encryption: z.enum(['tls', 'starttls', 'none']),
    username: singleLine(254),
    password: z.string().max(256).optional(),
    fromEmail: emailSchema,
    fromName: singleLine(120),
  })
  .strict()

const verifySmtpSchema = z
  .object({
    host: singleLine(253).optional(),
    port: z.coerce.number().int().min(1).max(65535).optional(),
    encryption: z.enum(['tls', 'starttls', 'none']).optional(),
    username: singleLine(254).optional(),
    password: z.string().max(256).optional(),
    fromEmail: emailSchema.optional(),
    fromName: singleLine(120).optional(),
  })
  .strict()
  .optional()

const testSendSchema = z
  .object({
    to: emailSchema,
  })
  .strict()

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null
  return typeof value === 'string' ? value : value.toISOString()
}

function maskPassword(hasPassword: boolean): string {
  return hasPassword ? '••••••••••••' : ''
}

interface AuditRow {
  id: string
  action: string
  actor_name: string | null
  created_at: Date | string
  after_diff: Record<string, unknown> | null
}

async function buildSmtpView(db: DataSource) {
  const stored = await readStoredSmtpRow(db)
  let envFallback: SmtpConfig | null = null
  try {
    envFallback = readSmtpConfig()
  } catch {
    envFallback = null
  }
  const auditRows = (await db.query(
    `SELECT e.id, e.action, u.name AS actor_name, e.created_at, e.after_diff
     FROM admin_audit_events e
     LEFT JOIN admin_users u ON u.id = e.actor_admin_id
     WHERE e.module = 'smtp'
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
    const hasPassword = Boolean(stored.encrypted_password)
    return {
      source: 'database' as const,
      enabled: stored.enabled,
      host: stored.host,
      port: Number(stored.port),
      encryption: stored.encryption as SmtpEncryption,
      username: stored.username,
      hasPassword,
      maskedPassword: maskPassword(hasPassword),
      fromEmail: stored.from_email,
      fromName: stored.from_name,
      lastVerifiedAt: toIso(stored.last_verified_at),
      lastTestStatus: stored.last_test_status,
      lastTestMessage: stored.last_test_message,
      updatedAt: toIso(stored.updated_at),
      recentAudit,
    }
  }

  if (envFallback) {
    return {
      source: 'env' as const,
      enabled: true,
      host: envFallback.host,
      port: envFallback.port,
      encryption: envFallback.encryption,
      username: envFallback.username,
      hasPassword: true,
      maskedPassword: maskPassword(true),
      fromEmail: envFallback.fromEmail,
      fromName: envFallback.fromName,
      lastVerifiedAt: null,
      lastTestStatus: null,
      lastTestMessage: null,
      updatedAt: null,
      recentAudit,
    }
  }

  return {
    source: 'unconfigured' as const,
    enabled: false,
    host: 'smtp.exmail.qq.com',
    port: 465,
    encryption: 'tls' as SmtpEncryption,
    username: '',
    hasPassword: false,
    maskedPassword: '',
    fromEmail: '',
    fromName: '存档期',
    lastVerifiedAt: null,
    lastTestStatus: null,
    lastTestMessage: null,
    updatedAt: null,
    recentAudit,
  }
}

@Controller('api/v1/admin/smtp')
export class SmtpAdminController {
  constructor(@Inject(DataSource) private readonly db: DataSource) {}

  @Get('settings')
  @RequirePermission('settings:edit', false)
  async getSettings() {
    return buildSmtpView(this.db)
  }

  @Put('settings')
  @RequirePermission('settings:edit', true)
  async updateSettings(@Req() req: AdminRequest, @Body() body: unknown) {
    const input = updateSmtpSchema.parse(body)
    if (input.encryption === 'none' && !LOOPBACK_HOSTS.has(input.host.toLowerCase())) {
      throw new BadRequestException('非本机地址必须启用 TLS 或 STARTTLS 加密')
    }

    const existing = await readStoredSmtpRow(this.db)
    let envFallback: SmtpConfig | null = null
    try {
      envFallback = readSmtpConfig()
    } catch {
      envFallback = null
    }

    const rawPassword = input.password?.trim() ?? ''
    let encryptedPassword = ''
    if (rawPassword) {
      if (/[\r\n\0]/.test(rawPassword)) {
        throw new BadRequestException('SMTP 授权码包含非法字符')
      }
      encryptedPassword = encryptSmtpPassword(rawPassword)
    } else if (existing?.encrypted_password) {
      encryptedPassword = existing.encrypted_password
    } else if (envFallback?.password) {
      encryptedPassword = encryptSmtpPassword(envFallback.password)
    } else {
      throw new BadRequestException('首次保存 SMTP 配置必须提供授权码或密码')
    }

    await this.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO admin_smtp_settings
           (id, enabled, host, port, encryption, username, encrypted_password, from_email, from_name, updated_at, updated_by)
         VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, now(), $9)
         ON CONFLICT (id) DO UPDATE SET
           enabled = EXCLUDED.enabled,
           host = EXCLUDED.host,
           port = EXCLUDED.port,
           encryption = EXCLUDED.encryption,
           username = EXCLUDED.username,
           encrypted_password = EXCLUDED.encrypted_password,
           from_email = EXCLUDED.from_email,
           from_name = EXCLUDED.from_name,
           updated_at = now(),
           updated_by = EXCLUDED.updated_by`,
        [
          input.enabled,
          input.host,
          input.port,
          input.encryption,
          input.username,
          encryptedPassword,
          input.fromEmail,
          input.fromName,
          req.admin?.id ?? null,
        ],
      )
      await audit(tx, req, {
        module: 'smtp',
        action: 'smtp.settings.update',
        resourceType: 'admin_smtp_settings',
        resourceId: '1',
        after: {
          enabled: input.enabled,
          host: input.host,
          port: input.port,
          encryption: input.encryption,
          username: input.username,
          fromEmail: input.fromEmail,
          fromName: input.fromName,
          authRotated: Boolean(rawPassword),
        },
      })
    })

    return buildSmtpView(this.db)
  }

  @Post('verify')
  @HttpCode(200)
  @RequirePermission('settings:edit', true)
  async verify(@Req() req: AdminRequest, @Body() body: unknown) {
    const draft = verifySmtpSchema.parse(body ?? undefined)
    const stored = await readStoredSmtpRow(this.db)
    const resolved = await resolveRuntimeSmtpConfig(this.db)
    let baseConfig = resolved.config
    if (!baseConfig && stored) {
      baseConfig = {
        host: stored.host,
        port: Number(stored.port),
        encryption: stored.encryption,
        username: stored.username,
        password: decryptSmtpPassword(stored.encrypted_password),
        fromEmail: stored.from_email,
        fromName: stored.from_name,
      }
    }

    const effective: SmtpConfig | null = draft?.host
      ? {
          host: draft.host,
          port: draft.port ?? baseConfig?.port ?? 465,
          encryption: draft.encryption ?? baseConfig?.encryption ?? 'tls',
          username: draft.username ?? baseConfig?.username ?? '',
          password: draft.password?.trim() || baseConfig?.password || '',
          fromEmail: draft.fromEmail ?? baseConfig?.fromEmail ?? draft.username ?? '',
          fromName: draft.fromName ?? baseConfig?.fromName ?? '存档期',
        }
      : baseConfig

    if (!effective || !effective.host || !effective.username || !effective.password) {
      throw new ServiceUnavailableException('SMTP 尚未配置完整，请先填写主机、账号与授权码')
    }
    if (effective.encryption === 'none' && !LOOPBACK_HOSTS.has(effective.host.toLowerCase())) {
      throw new BadRequestException('非本机地址必须启用 TLS 或 STARTTLS 加密')
    }

    const startedAt = Date.now()
    const verifiedAt = new Date().toISOString()
    let ok = false
    let message = 'TLS 与 SMTP 认证握手成功'
    try {
      await verifySmtpConnection(effective)
      ok = true
    } catch (error) {
      message = error instanceof Error ? error.message : 'SMTP 连接失败'
    }
    const latencyMs = Date.now() - startedAt

    await this.db.transaction(async (tx) => {
      if (stored && !draft?.host) {
        await tx.query(
          `UPDATE admin_smtp_settings
           SET last_verified_at = now(), last_test_status = $1, last_test_message = $2
           WHERE id = 1`,
          [ok ? 'ok' : 'error', message.slice(0, 200)],
        )
      }
      await audit(tx, req, {
        module: 'smtp',
        action: 'smtp.verify',
        resourceType: 'admin_smtp_settings',
        resourceId: '1',
        after: {
          ok,
          host: effective.host,
          port: effective.port,
          encryption: effective.encryption,
          latencyMs,
          detail: message.slice(0, 200),
        },
      })
    })

    return {
      ok,
      latencyMs,
      host: effective.host,
      port: effective.port,
      encryption: effective.encryption,
      fromEmail: effective.fromEmail,
      message,
      verifiedAt,
    }
  }

  @Post('test-send')
  @HttpCode(200)
  @RequirePermission('settings:edit', true)
  async testSend(@Req() req: AdminRequest, @Body() body: unknown) {
    const input = testSendSchema.parse(body)
    const resolved = await resolveRuntimeSmtpConfig(this.db)
    if (!resolved.config) {
      throw new ServiceUnavailableException(
        resolved.disabled ? 'SMTP 发信服务当前已停用，请先启用后再发送测试邮件' : 'SMTP 尚未配置',
      )
    }
    const stored = await readStoredSmtpRow(this.db)
    const startedAt = Date.now()
    const sentAt = new Date().toISOString()
    let ok = false
    let message = '测试邮件已投递至 SMTP 服务器'
    try {
      await sendSmtpMail(resolved.config, {
        to: input.to,
        subject: '存档期管理后台 SMTP 测试邮件',
        text: [
          '您好，',
          '',
          '这是一封来自存档期管理后台（todo.supdance.com）的 SMTP 连通性测试邮件。',
          `发信时间（UTC）：${sentAt}`,
          `SMTP 服务器：${resolved.config.host}:${resolved.config.port} (${resolved.config.encryption.toUpperCase()})`,
          `操作管理员：${req.admin?.name || 'Super Admin'}`,
        ].join('\n'),
      })
      ok = true
    } catch (error) {
      message = error instanceof Error ? error.message : '测试邮件发送失败'
    }
    const latencyMs = Date.now() - startedAt

    await this.db.transaction(async (tx) => {
      if (stored) {
        await tx.query(
          `UPDATE admin_smtp_settings
           SET last_verified_at = now(), last_test_status = $1, last_test_message = $2
           WHERE id = 1`,
          [ok ? 'ok' : 'error', message.slice(0, 200)],
        )
      }
      await audit(tx, req, {
        module: 'smtp',
        action: 'smtp.test_send',
        resourceType: 'admin_smtp_settings',
        resourceId: '1',
        after: {
          ok,
          recipientDomain: input.to.split('@')[1] || '',
          latencyMs,
          detail: message.slice(0, 200),
        },
      })
    })

    return {
      ok,
      to: input.to,
      latencyMs,
      sentAt,
      message,
    }
  }
}
