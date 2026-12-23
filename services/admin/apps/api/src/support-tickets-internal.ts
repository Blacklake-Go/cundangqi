import { createHash, timingSafeEqual } from 'node:crypto'
import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Res,
  type INestApplication,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { DataSource } from 'typeorm'
import { z } from 'zod'
import { v3UserExportSource } from '@cundangqi/domain'
import { Authenticated, RequirePermission } from './security'

const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024
const MAX_ATTACHMENTS_PER_TICKET = 4
const FILENAME_RE = /^[a-f0-9]{24,64}\.(?:png|webp|jpg|jpeg)$/

const attachmentInputSchema = z.strictObject({
  contentType: z.enum(['image/png', 'image/webp', 'image/jpeg']),
  dataBase64: z.string().min(16).max(3_200_000),
})

const createFeedbackTicketSchema = z.strictObject({
  userId: z.string().uuid(),
  rootCode: z.string().trim().min(1).max(32),
  category: z.enum(['bug', 'feature', 'experience', 'other']),
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().min(5).max(2000),
  clientSource: z.string().trim().min(1).max(120),
  clientMeta: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
  attachments: z.array(attachmentInputSchema).max(MAX_ATTACHMENTS_PER_TICKET).optional(),
})

const listQuerySchema = z.object({
  userId: z.string().uuid(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})

const internalAttachmentQuerySchema = z.object({
  userId: z.string().uuid(),
})

type StoredAttachmentMeta = {
  filename: string
  content_type: string
  size_bytes: number
}

function extForContentType(contentType: 'image/png' | 'image/webp' | 'image/jpeg'): string {
  if (contentType === 'image/png') return 'png'
  if (contentType === 'image/webp') return 'webp'
  return 'jpg'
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

function mapAttachments(raw: unknown) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (item): item is StoredAttachmentMeta =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as StoredAttachmentMeta).filename === 'string' &&
        FILENAME_RE.test((item as StoredAttachmentMeta).filename),
    )
    .map((item) => ({
      filename: item.filename,
      content_type: typeof item.content_type === 'string' ? item.content_type : 'image/png',
      size_bytes: typeof item.size_bytes === 'number' && item.size_bytes > 0 ? item.size_bytes : 1,
      url: `/api/v1/client/feedback/attachments/${item.filename}`,
    }))
}

function verifyInternalToken(req: Request): boolean {
  const expected = (process.env.SOCIAL_AUTH_INTERNAL_TOKEN || '').trim()
  const provided = String(req.headers['x-internal-token'] || '').trim()
  if (!expected || !provided) return false
  const expectedBuf = Buffer.from(expected, 'utf8')
  const providedBuf = Buffer.from(provided, 'utf8')
  return expectedBuf.length === providedBuf.length && timingSafeEqual(expectedBuf, providedBuf)
}

async function readJsonBody(req: Request): Promise<unknown> {
  if (req.body && typeof req.body === 'object') return req.body
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > 12 * 1024 * 1024) throw Object.assign(new Error('payload too large'), { status: 413 })
    chunks.push(buf)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

@Authenticated()
@Controller('api/v1/admin/support-tickets')
export class SupportTicketAssetsController {
  constructor(@Inject(DataSource) private readonly db: DataSource) {}

  @Get('attachments/:filename')
  @RequirePermission('tickets:view')
  async getAttachment(@Param('filename') filename: string, @Res() res: Response) {
    if (!FILENAME_RE.test(filename)) {
      throw new BadRequestException('非法的附件文件名')
    }
    const [row] = await this.db.query<{ content_type: string; data: Buffer }[]>(
      'SELECT content_type, data FROM support_ticket_attachments WHERE filename=$1',
      [filename],
    )
    if (!row) throw new NotFoundException('附件不存在')
    res.set({
      'Content-Type': row.content_type,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    })
    res.status(200).send(row.data)
  }
}

export function mountInternalSupportTicketRoutes(
  app: INestApplication,
  db: DataSource,
  v3: DataSource | null,
) {
  const expressApp = app.getHttpAdapter().getInstance()
  const v3Source = v3 ? v3UserExportSource(v3) : null
  const audienceKey = v3Source ? 'v3:' + v3Source.key : null

  expressApp.post('/api/v1/internal/support-tickets', async (req: Request, res: Response) => {
    if (!verifyInternalToken(req)) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'internal token required' } })
      return
    }
    if (!v3Source || !audienceKey) {
      res.status(503).json({ error: { code: 'TICKETS_UNAVAILABLE', message: 'v3 bridge unavailable' } })
      return
    }
    let input: z.infer<typeof createFeedbackTicketSchema>
    try {
      const raw = await readJsonBody(req)
      input = createFeedbackTicketSchema.parse(raw)
    } catch (err) {
      const status = err && typeof err === 'object' && 'status' in err && (err as { status?: number }).status === 413 ? 413 : 400
      res.status(status).json({ error: { code: 'INVALID_INPUT', message: '请检查反馈标题、内容与参数格式' } })
      return
    }
    try {
      const [user] = await v3Source.db.query<{ id: string; root_code: string }[]>(
        "SELECT id, root_code FROM public.users WHERE id=$1 AND status='active'",
        [input.userId],
      )
      if (!user) {
        res.status(404).json({ error: { code: 'USER_NOT_FOUND', message: '用户不存在或已停用' } })
        return
      }
      const parsedAttachments: Array<{
        filename: string
        contentType: 'image/png' | 'image/webp' | 'image/jpeg'
        data: Buffer
      }> = []
      for (const att of input.attachments ?? []) {
        const cleaned = att.dataBase64.replace(/^data:image\/(?:png|webp|jpeg);base64,/, '').trim()
        const buf = Buffer.from(cleaned, 'base64')
        if (!buf.length || buf.length > MAX_ATTACHMENT_BYTES) {
          res.status(400).json({ error: { code: 'INVALID_ATTACHMENT', message: '单张截图需小于或等于 2 MB' } })
          return
        }
        if (!isValidImageBytes(att.contentType, buf)) {
          res.status(400).json({ error: { code: 'INVALID_ATTACHMENT', message: '仅支持有效的 PNG、JPG 或 WebP 图片' } })
          return
        }
        const digest = createHash('sha256').update(buf).digest('hex').slice(0, 32)
        const filename = `${digest}.${extForContentType(att.contentType)}`
        parsedAttachments.push({ filename, contentType: att.contentType, data: buf })
      }

      const seenFiles = new Set<string>()
      const attachmentMeta: StoredAttachmentMeta[] = []
      for (const item of parsedAttachments) {
        if (seenFiles.has(item.filename)) continue
        seenFiles.add(item.filename)
        await db.query(
          `INSERT INTO support_ticket_attachments(filename, content_type, size_bytes, data, audience, external_user_id)
           VALUES($1, $2, $3, $4, $5, $6)
           ON CONFLICT (filename) DO NOTHING`,
          [item.filename, item.contentType, item.data.length, item.data, audienceKey, user.id],
        )
        attachmentMeta.push({
          filename: item.filename,
          content_type: item.contentType,
          size_bytes: item.data.length,
        })
      }

      const [created] = await db.query<
        {
          id: string
          category: 'bug' | 'feature' | 'experience' | 'other'
          title: string
          description: string
          client_source: string
          status: string
          created_at: Date | string
          attachments: unknown
        }[]
      >(
        `INSERT INTO support_tickets(title, category, description, client_source, client_meta, attachments, audience, external_user_id, external_root_code)
         VALUES($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)
         RETURNING id, category, title, description, client_source, status, created_at, attachments`,
        [
          input.title,
          input.category,
          input.description,
          input.clientSource,
          JSON.stringify(input.clientMeta ?? {}),
          JSON.stringify(attachmentMeta),
          audienceKey,
          user.id,
          user.root_code,
        ],
      )
      res.status(201).json({
        id: created.id,
        category: created.category,
        title: created.title,
        description: created.description,
        client_source: created.client_source,
        status: created.status,
        created_at: created.created_at instanceof Date ? created.created_at.toISOString() : String(created.created_at),
        attachments: mapAttachments(created.attachments),
        replies: [],
      })
    } catch {
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: '工单创建失败' } })
    }
  })

  expressApp.get('/api/v1/internal/support-tickets', async (req: Request, res: Response) => {
    if (!verifyInternalToken(req)) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'internal token required' } })
      return
    }
    if (!v3Source || !audienceKey) {
      res.status(503).json({ error: { code: 'TICKETS_UNAVAILABLE', message: 'v3 bridge unavailable' } })
      return
    }
    const parsed = listQuerySchema.safeParse(req.query)
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'INVALID_INPUT', message: '缺少有效的用户标识' } })
      return
    }
    try {
      const rows = await db.query<
        {
          id: string
          category: string
          title: string
          description: string
          client_source: string
          status: string
          created_at: Date | string
          attachments: unknown
          replies: Array<{ created_at: string; body: string }> | null
        }[]
      >(
        `SELECT t.id, t.category, t.title, t.description, t.client_source, t.status, t.created_at, t.attachments,
                coalesce(
                  (SELECT jsonb_agg(jsonb_build_object('created_at', to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'body', m.body) ORDER BY m.created_at ASC)
                     FROM support_ticket_messages m WHERE m.ticket_id=t.id),
                  '[]'::jsonb
                ) AS replies
           FROM support_tickets t
          WHERE t.audience=$1 AND t.external_user_id=$2
          ORDER BY t.created_at DESC, t.id DESC
          LIMIT $3`,
        [audienceKey, parsed.data.userId, parsed.data.limit],
      )
      res.status(200).json({
        items: rows.map((row) => ({
          id: row.id,
          category: ['bug', 'feature', 'experience', 'other'].includes(row.category)
            ? row.category
            : 'other',
          title: row.title,
          description: row.description || '',
          client_source: row.client_source || 'client',
          status: row.status === 'closed' ? 'closed' : 'open',
          created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
          attachments: mapAttachments(row.attachments),
          replies: Array.isArray(row.replies) ? row.replies : [],
        })),
      })
    } catch {
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: '读取反馈列表失败' } })
    }
  })

  expressApp.get('/api/v1/internal/support-tickets/attachments/:filename', async (req: Request, res: Response) => {
    if (!verifyInternalToken(req)) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'internal token required' } })
      return
    }
    if (!v3Source || !audienceKey) {
      res.status(503).json({ error: { code: 'TICKETS_UNAVAILABLE', message: 'v3 bridge unavailable' } })
      return
    }
    const filename = String(req.params.filename || '')
    if (!FILENAME_RE.test(filename)) {
      res.status(400).json({ error: { code: 'INVALID_INPUT', message: '非法的附件文件名' } })
      return
    }
    const parsed = internalAttachmentQuerySchema.safeParse(req.query)
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'INVALID_INPUT', message: '缺少有效的用户标识' } })
      return
    }
    try {
      const [owned] = await db.query<{ content_type: string; data: Buffer }[]>(
        `SELECT a.content_type, a.data
           FROM support_ticket_attachments a
          WHERE a.filename=$1
            AND EXISTS (
              SELECT 1 FROM support_tickets t
               WHERE t.audience=$2
                 AND t.external_user_id=$3
                 AND t.attachments @> jsonb_build_array(jsonb_build_object('filename', $1::text))
            )`,
        [filename, audienceKey, parsed.data.userId],
      )
      if (!owned) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: '附件不存在' } })
        return
      }
      res.set({
        'Content-Type': owned.content_type,
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      })
      res.status(200).send(owned.data)
    } catch {
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: '读取附件失败' } })
    }
  })
}
