import { z } from 'zod'
import { appKey, env, reason, version } from '@cundangqi/validation'
import { emailSchema } from './auth'
const id = z.uuid(),
  title = z.string().trim().min(1).max(100),
  body = z.string().trim().min(1).max(5000)
const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.:-]{0,79}$/)
const scope = z.string().regex(/^[a-z][a-z_]{0,40}:(read|write)$/)
const names = z
  .array(id)
  .max(500)
  .refine((v) => new Set(v).size === v.length)
const webUrl = z.url({ protocol: /^https$/ }).refine((v) => {
  const u = new URL(v)
  return !u.username && !u.password && !u.hash && !v.includes('*') && !u.search
})
const standard = z.strictObject({ id, reason })
const targets = standard.extend({ app: appKey })
const role = z.string().regex(/^role_[a-z_]{1,40}$/)
export const schemas = {
  'finance.snapshot': z.strictObject({
    ids: names.refine((v) => v.length > 0),
    payerId: id,
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    reason,
  }),
  'finance.export': z.strictObject({ ids: names.refine((v) => v.length > 0), reason }),
  'finance.download': standard,
  'finance.revoke': standard,
  'finance.difference.resolve': standard,
  decide: standard.extend({ decision: z.enum(['approved', 'rejected']) }),
  disable: standard,
  restore: standard,
  delete: standard,
  merge: standard,
  unlink: standard,
  revoke: standard,
  'revoke-all': standard.extend({ id: z.union([id, z.string().regex(/^[A-Z0-9]{8}$/)]) }),
  resolve: standard,
  export: z.strictObject({ ids: names.refine((a) => a.length > 0), reason }),
  adjust: standard.extend({
    amount: z.string().regex(/^(0|[1-9]\d{0,15})(\.\d{1,2})?$/),
    direction: z.enum(['deduction', 'addition']),
    v3Reason: z.enum(['tax', 'commission', 'overtime']).optional(),
  }),
  download: standard,
  reveal: standard,
  sensitive: standard.extend({ ticket: id }),
  'assign-request': standard,
  'revoke-download': standard,
  version: z.strictObject({ app: appKey, version, notes: body, reason }),
  release: standard,
  rollback: standard,
  minimum: targets.omit({ id: true }).extend({ version }),
  flag: z.strictObject({
    app: appKey,
    key,
    env,
    percentage: z.number().int().min(0).max(100),
    whitelist: names,
    reason,
  }),
  'flag.rollout': standard.extend({
    ruleVersion: id,
    percentage: z.number().int().min(0).max(100),
  }),
  'flag.rollback': standard,
  maintenance: z.strictObject({
    app: appKey,
    env,
    notice: body,
    active: z.boolean(),
    expectedRecoveryAt: z.iso.datetime().optional(),
    allowExistingSessions: z.boolean().optional(),
    expectedWindow: z.union([id, z.literal('none')]).optional(),
    reason,
  }),
  announcement: z.strictObject({
    title,
    body,
    app: appKey.optional(),
    startsAt: z.iso.datetime().optional(),
    reason,
  }),
  edit: standard.extend({ title, body, app: appKey.optional(), startsAt: z.iso.datetime().optional() }),
  publish: standard,
  withdraw: standard,
  notify: z.strictObject({
    userId: id,
    channel: z.enum(['inbox', 'push', 'wechat']),
    templateId: key.optional(),
    body,
    reason,
  }),
  template: z.strictObject({ templateId: key, title, quota: z.number().int().min(0).max(1000000), reason }),
  legal: z.strictObject({ title, version, body, reason }),
  ticket: z.strictObject({ title, userId: id, reason }),
  claim: standard,
  reply: standard.extend({ body, close: z.boolean() }),
  platform: z.strictObject({ name: title, reason }),
  mcp: z.strictObject({
    name: title,
    platformId: id,
    transport: z.enum(['Streamable HTTP', 'SSE']),
    endpoint: webUrl,
    reason,
  }),
  'mcp.disable': standard,
  tool: z.strictObject({
    name: key,
    serverId: id,
    scope,
    policy: z.enum(['confirm', 'read', 'deny']),
    fields: z.array(key).max(32),
    reason,
  }),
  sandbox: standard.extend({
    env: z.literal('SANDBOX'),
    scope,
    confirmed: z.boolean(),
    input: z.record(key, z.string().max(200)),
  }),
  'tool.publish': standard,
  'tool.offline': standard,
  skill: z.strictObject({ name: title, version, tools: names.refine((v) => v.length > 0), reason }),
  cli: z.strictObject({ name: title, version, ttl: z.number().int().min(60).max(86400), reason }),
  'cli.revoke': standard,
  oauth: z.strictObject({
    name: title,
    platformId: id,
    uri: webUrl,
    secretRef: z.string().regex(/^sec_ref:\/\/vault\/[a-zA-Z0-9_/-]{1,150}$/),
    reason,
  }),
  scopes: standard.extend({ scopes: z.array(scope).min(1).max(80) }),
  disconnect: standard,
  'agent.config': z.strictObject({
    env,
    qps: z.number().int().min(1).max(1000000),
    enabled: z.boolean(),
    readonly: z.boolean(),
    reason,
  }),
  'admin.create': z.strictObject({ name: title.max(80), email: emailSchema, role, reason }),
  'admin.role': standard.extend({ role }),
  'admin.status': standard.extend({ status: z.enum(['active', 'disabled']) }),
  'role.permission': z.strictObject({ role, permission: key, enabled: z.boolean(), reason }),
  'system.settings': z.strictObject({
    periodDay: z.number().int().min(1).max(28),
    baseCurrency: z.enum(['CNY', 'USD', 'EUR']),
    reason,
  }),
  'backup.restore': standard,
}
export type Command = keyof typeof schemas
export type Payload<K extends Command> = z.output<(typeof schemas)[K]>
