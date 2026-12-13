import { Controller, Get, Header, Query, Req, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import {
  clientReleaseContextSchema,
  clientReleaseQuerySchema,
  type ClientReleaseContext,
} from '@cundangqi/contracts'
import { readClientRelease, type ClientReleaseQuery } from '@cundangqi/domain'

// Register only in a user API that applies its existing UserAuthGuard globally.
// Never add it to the Admin bootstrap. The controller also fails closed without
// the verified subject placed on the request by the user API guard.
export function createClientReleaseController(input: ClientReleaseContext, query: ClientReleaseQuery) {
  const context = clientReleaseContextSchema.parse(input)
  @Controller('client/release-config')
  class ClientReleaseController {
    @Get()
    @Header('Cache-Control', 'private, no-store')
    async read(
      @Req() req: { userId?: string },
      @Query() params: unknown,
      @Res({ passthrough: true }) response: Response,
    ) {
      // The user API can resolve a different Nest version and exception filter.
      const reject = (status: number, code: string, message: string) => {
        response.status(status)
        return { code, message }
      }
      const actor = z.uuid().safeParse(req.userId)
      if (!actor.success) return reject(401, 'UNAUTHENTICATED', '用户会话不可用')
      const parsed = clientReleaseQuerySchema.safeParse(params)
      if (!parsed.success) return reject(400, 'VALIDATION_ERROR', '客户端版本参数无效')
      const config = await readClientRelease(query, context, actor.data, parsed.data.version)
      return config ?? reject(403, 'FORBIDDEN', '发布配置不可用')
    }
  }
  return ClientReleaseController
}
