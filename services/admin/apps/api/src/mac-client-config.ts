import { createHash, timingSafeEqual } from 'node:crypto'
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  Res,
  type INestApplication,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { DataSource } from 'typeorm'
import { z } from 'zod'
import { allowed, pages } from '@cundangqi/admin-permissions'
import { audit, Authenticated, RequirePermission, type AdminRequest } from './security'

const DEFAULT_WEBSITE_URL = 'https://todo.supdance.com'
const DEFAULT_WECHAT_QR_CAPTION = '微信扫一扫 · 打开「存档期」小程序'
const ASSET_PATH_RE = /^\/api\/v1\/client\/mac-client-config\/assets\/[a-f0-9]{24,64}\.(?:png|webp|jpg|jpeg)$/
const FILENAME_RE = /^[a-f0-9]{24,64}\.(?:png|webp|jpg|jpeg)$/

const httpsLinkUrl = z
  .string()
  .trim()
  .max(512)
  .refine((value) => {
    try {
      const parsed = new URL(value)
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password
    } catch {
      return false
    }
  }, '链接必须是无凭据的 HTTPS 地址')

const assetOrHttpsUrl = z
  .string()
  .trim()
  .max(512)
  .refine((value) => {
    if (ASSET_PATH_RE.test(value)) return true
    try {
      const parsed = new URL(value)
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password
    } catch {
      return false
    }
  }, '素材地址必须是已上传素材路径或无凭据的 HTTPS 图片地址')

const updateSchema = z.strictObject({
  websiteUrl: httpsLinkUrl.nullable(),
  iosDownloadUrl: httpsLinkUrl.nullable(),
  androidDownloadUrl: httpsLinkUrl.nullable(),
  wechatQrImageUrl: assetOrHttpsUrl.nullable(),
  wechatQrCaption: z.string().trim().min(1).max(120),
  websiteIconUrl: assetOrHttpsUrl.nullable(),
  wechatIconUrl: assetOrHttpsUrl.nullable(),
  iosIconUrl: assetOrHttpsUrl.nullable(),
  androidIconUrl: assetOrHttpsUrl.nullable(),
  revision: z.number().int().nonnegative(),
  reason: z.string().trim().min(3).max(500),
})

const uploadAssetSchema = z.strictObject({
  contentType: z.enum(['image/png', 'image/webp', 'image/jpeg']),
  dataBase64: z.string().min(16).max(3_200_000),
})

type ConfigRow = {
  website_url: string | null
  ios_download_url: string | null
  android_download_url: string | null
  wechat_qr_image_url: string | null
  wechat_qr_caption: string | null
  website_icon_url: string | null
  wechat_icon_url: string | null
  ios_icon_url: string | null
  android_icon_url: string | null
  updated_at: Date | string | null
  revision: number
}

function requireAppsOverviewAccess(req: AdminRequest) {
  const page = pages.find((item) => item.id === 'ADMIN-APP-001')
  if (!page || !allowed(page, req.admin)) throw new ForbiddenException('无权访问此页面')
}

function isValidImageBytes(contentType: string, buf: Buffer): boolean {
  if (contentType === 'image/png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    )
  }
  if (contentType === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  }
  if (contentType === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    )
  }
  return false
}

export async function readMacClientConfig(db: DataSource) {
  const [row] = (await db.query(
    `SELECT website_url,ios_download_url,android_download_url,
            wechat_qr_image_url,wechat_qr_caption,
            website_icon_url,wechat_icon_url,ios_icon_url,android_icon_url,
            updated_at,revision
     FROM admin_mac_client_config WHERE id=1`,
  )) as ConfigRow[]
  return {
    websiteUrl: row ? row.website_url : DEFAULT_WEBSITE_URL,
    iosDownloadUrl: row?.ios_download_url ?? null,
    androidDownloadUrl: row?.android_download_url ?? null,
    wechatQrImageUrl: row?.wechat_qr_image_url ?? null,
    wechatQrCaption: row?.wechat_qr_caption || DEFAULT_WECHAT_QR_CAPTION,
    websiteIconUrl: row?.website_icon_url ?? null,
    wechatIconUrl: row?.wechat_icon_url ?? null,
    iosIconUrl: row?.ios_icon_url ?? null,
    androidIconUrl: row?.android_icon_url ?? null,
    updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    revision: Number(row?.revision ?? 0),
  }
}

@Authenticated()
@Controller('api/v1/admin/mac-client-config')
export class MacClientConfigController {
  constructor(@Inject(DataSource) private readonly db: DataSource) {}

  @Get()
  @RequirePermission('apps:view')
  get(@Req() req: AdminRequest) {
    requireAppsOverviewAccess(req)
    return readMacClientConfig(this.db)
  }

  @Put()
  @RequirePermission('apps:edit', true)
  async update(@Req() req: AdminRequest, @Body() body: unknown) {
    requireAppsOverviewAccess(req)
    const input = updateSchema.parse(body)
    await this.db.transaction(async (tx) => {
      await tx.query('INSERT INTO admin_mac_client_config(id) VALUES(1) ON CONFLICT (id) DO NOTHING')
      const [before] = (await tx.query(
        `SELECT website_url,ios_download_url,android_download_url,
                wechat_qr_image_url,wechat_qr_caption,
                website_icon_url,wechat_icon_url,ios_icon_url,android_icon_url,revision
         FROM admin_mac_client_config WHERE id=1 FOR UPDATE`,
      )) as ConfigRow[]
      if (!before) throw new ConflictException('macOS 客户端配置暂不可用，请刷新后重试')
      if (Number(before.revision) !== input.revision) {
        throw new ConflictException('macOS 客户端配置已被其他管理员修改，请刷新后重试')
      }
      await tx.query(
        `UPDATE admin_mac_client_config
         SET website_url=$1,
             ios_download_url=$2,
             android_download_url=$3,
             wechat_qr_image_url=$4,
             wechat_qr_caption=$5,
             website_icon_url=$6,
             wechat_icon_url=$7,
             ios_icon_url=$8,
             android_icon_url=$9,
             updated_at=now(),
             updated_by=$10,
             revision=revision+1
         WHERE id=1`,
        [
          input.websiteUrl,
          input.iosDownloadUrl,
          input.androidDownloadUrl,
          input.wechatQrImageUrl,
          input.wechatQrCaption,
          input.websiteIconUrl,
          input.wechatIconUrl,
          input.iosIconUrl,
          input.androidIconUrl,
          req.admin.id,
        ],
      )
      await audit(tx, req, {
        module: 'apps',
        action: 'app.mac-client-config.update',
        resourceType: 'admin_mac_client_config',
        resourceId: 'macos',
        before: {
          website_url: before.website_url,
          ios_download_url: before.ios_download_url,
          android_download_url: before.android_download_url,
          wechat_qr_image_url: before.wechat_qr_image_url,
          wechat_qr_caption: before.wechat_qr_caption,
          website_icon_url: before.website_icon_url,
          wechat_icon_url: before.wechat_icon_url,
          ios_icon_url: before.ios_icon_url,
          android_icon_url: before.android_icon_url,
          revision: before.revision,
        },
        after: {
          website_url: input.websiteUrl,
          ios_download_url: input.iosDownloadUrl,
          android_download_url: input.androidDownloadUrl,
          wechat_qr_image_url: input.wechatQrImageUrl,
          wechat_qr_caption: input.wechatQrCaption,
          website_icon_url: input.websiteIconUrl,
          wechat_icon_url: input.wechatIconUrl,
          ios_icon_url: input.iosIconUrl,
          android_icon_url: input.androidIconUrl,
          revision: input.revision + 1,
        },
        reason: input.reason,
      })
    })
    return readMacClientConfig(this.db)
  }

  @Post('assets')
  @HttpCode(200)
  @RequirePermission('apps:edit', true)
  async uploadAsset(@Req() req: AdminRequest, @Body() body: unknown) {
    requireAppsOverviewAccess(req)
    const input = uploadAssetSchema.parse(body)
    const rawBase64 = input.dataBase64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').trim()
    const buf = Buffer.from(rawBase64, 'base64')
    if (buf.length < 16 || buf.length > 2 * 1024 * 1024) {
      throw new BadRequestException('图片大小需在 16B 至 2MB 之间')
    }
    if (!isValidImageBytes(input.contentType, buf)) {
      throw new BadRequestException('图片格式与文件内容不匹配，请上传 PNG/WebP/JPG')
    }
    const ext = input.contentType === 'image/png' ? 'png' : input.contentType === 'image/webp' ? 'webp' : 'jpg'
    const digestHex = createHash('sha256').update(buf).digest('hex').slice(0, 32)
    const filename = `${digestHex}.${ext}`
    await this.db.query(
      `INSERT INTO admin_mac_client_assets(filename, content_type, data, uploaded_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (filename) DO NOTHING`,
      [filename, input.contentType, buf, req.admin.id],
    )
    await audit(this.db.manager, req, {
      module: 'apps',
      action: 'app.mac-client-asset.upload',
      resourceType: 'admin_mac_client_assets',
      resourceId: filename,
      after: { filename, contentType: input.contentType, bytes: buf.length },
    })
    return {
      url: `/api/v1/client/mac-client-config/assets/${filename}`,
      adminUrl: `/api/v1/admin/mac-client-config/assets/${filename}`,
      filename,
    }
  }

  @Get('assets/:filename')
  @RequirePermission('apps:view')
  async getAsset(@Req() req: AdminRequest, @Param('filename') filename: string, @Res() res: Response) {
    requireAppsOverviewAccess(req)
    if (!FILENAME_RE.test(filename)) {
      throw new NotFoundException('素材不存在')
    }
    const rows = (await this.db.query(
      'SELECT content_type, data FROM admin_mac_client_assets WHERE filename=$1',
      [filename],
    )) as { content_type: string; data: Buffer }[]
    if (!rows.length) throw new NotFoundException('素材不存在')
    res.set({
      'Content-Type': rows[0].content_type,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    })
    res.status(200).send(rows[0].data)
  }
}

function verifyInternalToken(req: Request): boolean {
  const configured = (process.env.SOCIAL_AUTH_INTERNAL_TOKEN || '').trim()
  if (!configured) return false
  const received = String(req.headers['x-internal-token'] || '').trim()
  if (!received || received.length !== configured.length) return false
  return timingSafeEqual(Buffer.from(received, 'utf8'), Buffer.from(configured, 'utf8'))
}

export function mountInternalMacClientConfigRoutes(app: INestApplication, db: DataSource): void {
  const expressApp = app.getHttpAdapter().getInstance()

  expressApp.get('/api/v1/internal/mac-client-config', async (req: Request, res: Response) => {
    if (!verifyInternalToken(req)) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'internal token invalid' } })
      return
    }
    try {
      const cfg = await readMacClientConfig(db)
      res.set('Cache-Control', 'no-store')
      res.status(200).json({
        website_url: cfg.websiteUrl,
        ios_download_url: cfg.iosDownloadUrl,
        android_download_url: cfg.androidDownloadUrl,
        wechat_qr_image_url: cfg.wechatQrImageUrl,
        wechat_qr_caption: cfg.wechatQrCaption,
        website_icon_url: cfg.websiteIconUrl,
        wechat_icon_url: cfg.wechatIconUrl,
        ios_icon_url: cfg.iosIconUrl,
        android_icon_url: cfg.androidIconUrl,
        updated_at: cfg.updatedAt,
      })
    } catch {
      res.status(503).json({ error: { code: 'MAC_CONFIG_UNAVAILABLE', message: 'macOS 客户端配置读取失败' } })
    }
  })

  expressApp.get('/api/v1/internal/mac-client-config/assets/:filename', async (req: Request, res: Response) => {
    if (!verifyInternalToken(req)) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'internal token invalid' } })
      return
    }
    const filename = String(req.params.filename || '')
    if (!FILENAME_RE.test(filename)) {
      res.status(404).end()
      return
    }
    try {
      const rows = (await db.query(
        'SELECT content_type, data FROM admin_mac_client_assets WHERE filename=$1',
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
    } catch {
      res.status(503).end()
    }
  })
}
