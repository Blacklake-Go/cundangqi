import { Body, ConflictException, Controller, ForbiddenException, Get, Inject, Put, Req } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { z } from 'zod'
import { allowed, pages } from '@cundangqi/admin-permissions'
import { audit, Authenticated, RequirePermission, type AdminRequest } from './security'

const httpsUrl = z
  .url({ protocol: /^https$/ })
  .refine((value) => {
    const url = new URL(value)
    return !url.username && !url.password && !url.hash && !url.search
  }, '封面地址必须是无凭据、无查询参数的 HTTPS 图片链接')

const updateSchema = z.strictObject({
  friendImageUrl: httpsUrl.nullable(),
  timelineImageUrl: httpsUrl.nullable(),
  revision: z.number().int().nonnegative(),
  reason: z.string().trim().min(3).max(500),
})

type CoverRow = {
  friend_image_url: string | null
  timeline_image_url: string | null
  updated_at: Date | string | null
  revision: number
}

function requireAppDetailAccess(req: AdminRequest) {
  const page = pages.find((item) => item.id === 'ADMIN-APP-002')
  if (!page || !allowed(page, req.admin)) throw new ForbiddenException('无权访问此页面')
}

async function read(db: DataSource) {
  const [row] = (await db.query(
    `SELECT friend_image_url,timeline_image_url,updated_at,revision
     FROM admin_app_share_covers WHERE id=1`,
  )) as CoverRow[]
  return {
    friendImageUrl: row?.friend_image_url ?? null,
    timelineImageUrl: row?.timeline_image_url ?? null,
    updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    revision: Number(row?.revision ?? 0),
  }
}

@Authenticated()
@Controller('api/v1/admin/app-share-covers')
export class AppShareCoversController {
  constructor(@Inject(DataSource) private readonly db: DataSource) {}

  @Get()
  @RequirePermission('apps:view')
  get(@Req() req: AdminRequest) {
    requireAppDetailAccess(req)
    return read(this.db)
  }

  @Put()
  @RequirePermission('apps:edit', true)
  async update(@Req() req: AdminRequest, @Body() body: unknown) {
    requireAppDetailAccess(req)
    const input = updateSchema.parse(body)
    await this.db.transaction(async (tx) => {
      await tx.query('INSERT INTO admin_app_share_covers(id) VALUES(1) ON CONFLICT (id) DO NOTHING')
      const [before] = (await tx.query(
        `SELECT friend_image_url,timeline_image_url,revision FROM admin_app_share_covers
         WHERE id=1 FOR UPDATE`,
      )) as CoverRow[]
      if (!before) throw new ConflictException('分享封面配置暂不可用，请刷新后重试')
      if (Number(before.revision) !== input.revision)
        throw new ConflictException('分享封面配置已被其他管理员修改，请刷新后重试')
      await tx.query(
        `UPDATE admin_app_share_covers SET friend_image_url=$1,timeline_image_url=$2,
          updated_at=now(),updated_by=$3,revision=revision+1 WHERE id=1`,
        [input.friendImageUrl, input.timelineImageUrl, req.admin.id],
      )
      await audit(tx, req, {
        module: 'apps',
        action: 'app.share-covers.update',
        resourceType: 'admin_app_share_covers',
        resourceId: 'mini_program',
        before: {
          friend_image_url: before.friend_image_url,
          timeline_image_url: before.timeline_image_url,
          revision: before.revision,
        },
        after: {
          friend_image_url: input.friendImageUrl,
          timeline_image_url: input.timelineImageUrl,
          revision: input.revision + 1,
        },
        reason: input.reason,
      })
    })
    return read(this.db)
  }
}
