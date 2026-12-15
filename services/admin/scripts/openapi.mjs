import { writeFileSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { pages } from '@cundangqi/admin-permissions'
import {
  schemas,
  querySchema,
  growthDataSchema,
  growthPeriods,
  pageListFilters,
  dedicatedListFilters,
  clientReleaseSchema,
  clientReleaseQuerySchema,
  loginSchema,
  changePasswordSchema,
  mfaSchema,
  resetRequestSchema,
  resetSchema,
} from '@cundangqi/contracts'
const api = {
  openapi: '3.1.0',
  info: { title: '存档期 Admin', version: '2.0.0' },
  servers: [{ url: '/api/v1/admin' }],
  security: [{ admin: [] }],
  components: {
    securitySchemes: { admin: { type: 'apiKey', in: 'cookie', name: '__Host-cdq-admin' } },
    schemas: {},
  },
  paths: {},
}
const object = { type: 'object', additionalProperties: true }
const string = { type: 'string' }
const strings = { type: 'array', items: string }
const ref = (name) => ({ $ref: '#/components/schemas/' + name })
const dto = (schema) => {
  const obj = z.toJSONSchema(schema, { io: 'input' })
  delete obj.$schema
  return obj
}
const record = (properties) => ({ type: 'object', required: Object.keys(properties), properties })
api.components.schemas = {
  Admin: record({
    id: string, name: string, roles: strings, permissions: strings,
    mfaAt: { type: ['string', 'null'] }, passwordVerifiedAt: { type: ['string', 'null'] },
  }),
  Meta: record({ requestId: string, generatedAt: string }),
  Page: record({ rows: { type: 'array', items: object }, total: { type: 'integer' } }),
  Failure: record({ error: record({ code: string, message: string, requestId: string }) }),
}
api.components.schemas.Page.properties.appPreview = record({
  rows: { type: 'array', items: object },
  total: { type: 'integer' },
})
api.components.schemas.Page.properties.nativeSessionRevocation = { type: 'boolean' }
api.components.schemas.Page.properties.nativeFinanceAdjustments = { type: 'boolean' }
api.components.schemas.Page.properties.nativeFinanceSnapshots = { type: 'boolean' }
api.components.schemas.Page.properties.disabledFilters = { type: 'object', additionalProperties: string }
api.components.schemas.Page.properties.metrics = {
  type: 'object',
  additionalProperties: { oneOf: [{ type: 'string' }, { type: 'number' }] },
}
api.components.schemas.Page.properties.growth = {
  ...dto(growthDataSchema),
  description: '仅用户增长页返回。时间序列和职业汇总覆盖完整统计周期。',
}
const media = (schema) => ({ 'application/json': { schema } })
api.components.schemas.Page.properties.facets = {
  type: 'object',
  properties: {
    professions: { type: 'array', items: { type: 'string' } },
    categories: { type: 'array', items: { type: 'string' } },
  },
}
api.components.schemas.Page.properties.disableHistory = {
  description: '近期成功执行的账户禁用审计，仅账户安全页返回',
  type: 'array',
  items: record({
    id: string,
    rootId: string,
    executedAt: string,
    operator: string,
    reviewNote: { type: ['string', 'null'] },
  }),
}
function route(path, id, data, options = {}, body) {
  const method = body ? 'post' : 'get'
  api.paths[path] = {
    [method]: {
      operationId: id,
      ...options,
      ...(body ? { requestBody: { required: true, content: media(body) } } : {}),
      responses: {
        200: { description: '成功', content: media(record({ data, meta: ref('Meta') })) },
        default: { description: '校验、认证、权限、冲突、限流或服务错误', content: media(ref('Failure')) },
      },
    },
  }
}
for (const p of pages.filter((p) => p.permission)) {
  const parameters = Object.entries(dto(querySchema).properties)
    .filter(([name]) => !dedicatedListFilters.includes(name) || pageListFilters[p.id]?.includes(name))
    .map(([name, schema]) => ({
      in: 'query',
      name,
      schema:
        name === 'period'
          ? { ...schema, enum: p.id === 'ADMIN-DATA-001' ? growthPeriods : ['7d', '30d', 'today'] }
          : schema,
    }))
  const path = p.path.replace(/\[(\w+)\]/, (_, name) => {
    parameters.push({ in: 'path', name, required: true, schema: string })
    return '{' + name + '}'
  })
  route(path, p.id, ref('Page'), {
    parameters,
    summary: p.title,
    'x-permission': p.permission,
    'x-roles': p.roles,
    'x-step-up': p.stepUp,
  })
}
route('/capabilities', 'capabilities', strings)
route('/approvals', 'approvals', { type: 'array', items: object })
route('/auth/me', 'me', ref('Admin'))
for (const [name, schema] of Object.entries({
  login: loginSchema,
  mfa: mfaSchema,
  'reset/request': resetRequestSchema,
  reset: resetSchema,
  'password/change': changePasswordSchema,
  refresh: z.strictObject({}),
  logout: z.strictObject({}),
})) {
  const data = ['mfa', 'refresh'].includes(name)
    ? ref('Admin')
    : record({ [name === 'login' ? 'mfaRequired' : 'ok']: { type: 'boolean' } })
  route(
    '/auth/' + name,
    'auth_' + name.replace('/', '_'),
    data,
    ['logout', 'refresh', 'password/change'].includes(name) ? {} : { security: [] },
    dto(schema),
  )
}
for (const [name, schema] of Object.entries(schemas)) {
  route(
    '/actions/' + name,
    'command_' + name,
    object,
    {
      parameters: [
        { in: 'header', name: 'Idempotency-Key', required: true, schema: { type: 'string', format: 'uuid' } },
      ],
      'x-step-up': true,
    },
    dto(schema),
  )
}
const clientError = media(record({ code: string, message: string }))
const clientApi = {
  openapi: '3.1.0',
  info: { title: '存档期用户端发布配置', version: '1.0.0' },
  servers: [{ url: '/api/v1/client' }],
  security: [{ userSession: [] }],
  components: { securitySchemes: { userSession: { type: 'http', scheme: 'bearer' } } },
  paths: {
    '/release-config': {
      get: {
        operationId: 'readClientRelease',
        summary: '读取当前用户适用的已生效发布配置',
        parameters: [
          {
            in: 'query',
            name: 'version',
            required: true,
            schema: dto(clientReleaseQuerySchema).properties.version,
          },
        ],
        responses: {
          200: {
            description: '当前用户可用的版本、维护和开关决策',
            headers: { 'Cache-Control': { schema: { type: 'string', const: 'private, no-store' } } },
            content: media(dto(clientReleaseSchema)),
          },
          400: { description: '版本参数无效或提供未接受的查询键', content: clientError },
          401: { description: '用户会话无效', content: clientError },
          403: { description: '当前用户或应用配置不可用', content: clientError },
        },
      },
    },
  },
}
const v3ClientApi = structuredClone(clientApi)
v3ClientApi.info.title = '存档期 V3 用户端发布配置'
v3ClientApi.components.securitySchemes.userSession.bearerFormat = 'V3 opaque session token'
const v3Responses = v3ClientApi.paths['/release-config'].get.responses
const requestIdSchema = { type: 'string', format: 'uuid' }
v3Responses[200].content = media(record({ request_id: requestIdSchema, data: dto(clientReleaseSchema) }))
v3Responses[200].headers['X-Request-Id'] = { schema: requestIdSchema }
const v3ReleaseError = media(
  record({ request_id: requestIdSchema, error: record({ code: string, message: string }) }),
)
for (const code of [400, 401, 403]) v3Responses[code].content = v3ReleaseError
v3Responses[503] = { description: '发布配置或会话服务暂不可用', content: v3ReleaseError }
const outputs = {
  'docs/admin/openapi.json': api,
  'docs/admin/client-release-openapi.json': clientApi,
  'docs/admin/v3-client-release-openapi.json': v3ClientApi,
  'packages/api-client/src/forms.json': Object.fromEntries(
    Object.entries(schemas).map(([k, v]) => [k, dto(v)]),
  ),
}
for (const [name, s] of Object.entries(outputs)) {
  const source = JSON.stringify(s, null, 2) + '\n'
  if (process.argv.includes('--check')) {
    if (readFileSync(name, 'utf8') !== source) throw Error('Stale ' + name)
  } else writeFileSync(name, source)
}
console.log('OpenAPI 3.1', Object.keys(api.paths).length, 'Admin operations and 1 client operation')
