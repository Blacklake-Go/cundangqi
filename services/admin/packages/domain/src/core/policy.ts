import type { EntityManager } from 'typeorm'
import { z } from 'zod'
import { querySchema, type Result } from '@cundangqi/contracts'

export class CoreError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
  }
}
export type Actor = {
  id: string
  roles: readonly string[]
  permissions: readonly string[]
  approvalActions?: readonly string[]
}
export type Row = Record<string, unknown>
export type Page = Result
export const coreQuery = querySchema.extend({
  id: z.union([z.uuid(), z.string().regex(/^[A-Z0-9]{8}$/)]).optional(),
})
export type Query = z.infer<typeof coreQuery>
export function permit(actor: Actor, ...anyOf: string[]) {
  if (!anyOf.some((permission) => actor.permissions.includes(permission)))
    throw new CoreError(403, '无权执行此操作')
}
const roles: Record<string, string> = {
  SA: 'role_super_admin',
  PA: 'role_product_admin',
  OP: 'role_operations',
  CS: 'role_support',
  FA: 'role_finance_auditor',
  DO: 'role_devops',
  PR: 'role_privacy_auditor',
  RO: 'role_readonly_auditor',
}
const pages: Record<string, [string, string][]> = {
  DASH: [
    ['dashboard:view', 'SA PA OP CS FA DO PR RO'],
    ['dashboard:view', 'SA PA OP CS FA PR'],
    ['monitoring:view', 'SA DO PA RO'],
    ['audit:view', 'SA PR RO'],
  ],
  USER: [
    ['users:view', 'SA CS PR OP RO'],
    ['users:view users:edit', 'SA CS PR RO'],
    ['users:view users:edit', 'SA CS PR'],
    ['sessions:view sessions:disable', 'SA CS DO'],
    ['security:view security:disable', 'SA PR CS'],
    ['privacy:view privacy:approve', 'SA PR'],
    ['privacy:view privacy:approve', 'SA PR'],
    ['users:edit privacy:approve', 'SA PR CS'],
    ['security:disable privacy:approve', 'SA PR CS'],
    ['privacy:view users:export', 'SA PR'],
    ['audit:view privacy:view', 'SA PR RO'],
  ],
  BIZ: [
    ['schedules:view', 'SA CS FA RO'],
    ['schedules:view', 'SA CS FA RO'],
    ['todos:view', 'SA CS RO'],
    ['clients:view', 'SA CS FA RO'],
    ['followups:view', 'SA CS RO'],
    ['assets:view assets:decrypt_sensitive', 'SA PR CS'],
    ['biz_audit:view', 'SA PR FA RO'],
  ],
  FIN: [
    ['finance:view', 'SA FA RO'],
    ['finance:view finance:export', 'SA FA RO'],
    ['finance:view', 'SA FA RO'],
    ['finance:view finance:edit', 'SA FA'],
    ['finance:view finance:approve', 'SA FA'],
    ['finance:approve', 'SA FA'],
  ],
}
export function permitPage(actor: Actor, id: string) {
  const route = /^ADMIN-(DASH|USER|BIZ|FIN)-(\d{3})$/.exec(id)
  const rule = route && pages[route[1]][Number(route[2]) - 1]
  if (!rule) throw new CoreError(404, '页面不存在')
  if (!rule[1].split(' ').some((role) => actor.roles.includes(roles[role])))
    throw new CoreError(403, '此角色无权查看页面')
  permit(actor, ...rule[0].split(' '))
}

// All projected fields (including search) must already be safe for this actor.
export async function paginate(
  tx: EntityManager,
  sql: string,
  args: unknown[],
  q: Query,
  collation?: 'C',
): Promise<Page> {
  const bind = (value: unknown) => '$' + args.push(value)
  const search = bind(q.q || ''),
    status = bind(q.status || ''),
    sort = bind(q.sort || '_order')
  const direction = q.dir === 'asc' ? 'ASC' : 'DESC'
  const order = collation ? ' COLLATE "C"' : ''
  const [page] = await tx.query(
    `WITH source AS (SELECT to_jsonb(x) AS r FROM (${sql}) x),
    filtered AS (SELECT r,r->>${sort}::text AS v FROM source WHERE
      (${search}::text='' OR position(lower(${search}::text${order}) IN lower((r-'_order'-'头像')::text${order}))>0)
      AND (${status}::text='' OR r->>'状态'=${status} OR r->>'status'=${status})),
    items AS (SELECT r FROM filtered ORDER BY
      CASE WHEN v ~ '^-?[0-9]{1,40}([.][0-9]{1,8})?$' THEN v::numeric END ${direction} NULLS LAST,
      v${order} ${direction} NULLS LAST,(r->>'id')${order}${collation ? `,(r->>'来源')${order},(r->>'模块')${order}` : ''}
      LIMIT ${bind(q.pageSize)} OFFSET ${bind((q.page - 1) * q.pageSize)})
    SELECT (SELECT count(*)::int FROM filtered) AS total,
       coalesce(jsonb_agg(r-'_order'-'_search'),'[]'::jsonb) AS rows FROM items`,
    args,
  )
  return page
}

export async function countCards(
  tx: EntityManager,
  sql: string,
  args: unknown[],
  predicates: Record<string, string>,
): Promise<Record<string, number>> {
  const columns = Object.entries(predicates).map(
    ([label, condition]) => `count(*) FILTER(WHERE ${condition})::int AS "${label}"`,
  )
  const [metrics] = await tx.query(`SELECT ${columns.join(',')} FROM (${sql}) all_rows`, args)
  return metrics
}

export function paginateCardRows(
  tx: EntityManager,
  sql: string,
  args: unknown[],
  q: Query,
  predicates: Record<string, string>,
  collation?: 'C',
): Promise<Page> {
  const selected = q.status && Object.hasOwn(predicates, q.status) ? predicates[q.status] : undefined
  return selected
    ? paginate(tx, `SELECT * FROM (${sql}) f WHERE ${selected}`, args, { ...q, status: undefined }, collation)
    : paginate(tx, sql, args, q, collation)
}

export async function cardList(
  tx: EntityManager,
  sql: string,
  args: unknown[],
  q: Query,
  predicates: Record<string, string>,
  collation?: 'C',
): Promise<Page> {
  const params = [...args]
  const bind = (value: unknown) => '$' + params.push(value)
  const selected = q.status && Object.hasOwn(predicates, q.status) ? predicates[q.status] : undefined
  const search = bind(q.q || ''),
    status = bind(selected ? '' : q.status || ''),
    sort = bind(q.sort || '_order')
  const direction = q.dir === 'asc' ? 'ASC' : 'DESC'
  const order = collation ? ' COLLATE "C"' : ''
  const columns = Object.entries(predicates).map(
    ([label, condition]) => `count(*) FILTER(WHERE ${condition})::int AS "${label}"`,
  )
  const [page] = await tx.query(
    `WITH base AS MATERIALIZED (${sql}),
    card_metrics AS (SELECT ${columns.join(',')} FROM base),
    source AS (SELECT to_jsonb(x) AS r FROM base x${selected ? ` WHERE ${selected}` : ''}),
    filtered AS (SELECT r,r->>${sort}::text AS v FROM source WHERE
      (${search}::text='' OR position(lower(${search}::text${order}) IN lower((r-'_order'-'头像')::text${order}))>0)
      AND (${status}::text='' OR r->>'状态'=${status} OR r->>'status'=${status})),
    items AS (SELECT r FROM filtered ORDER BY
      CASE WHEN v ~ '^-?[0-9]{1,40}([.][0-9]{1,8})?$' THEN v::numeric END ${direction} NULLS LAST,
      v${order} ${direction} NULLS LAST,(r->>'id')${order}${collation ? `,(r->>'来源')${order},(r->>'模块')${order}` : ''}
      LIMIT ${bind(q.pageSize)} OFFSET ${bind((q.page - 1) * q.pageSize)})
    SELECT (SELECT count(*)::int FROM filtered) AS total,
       coalesce(jsonb_agg(r-'_order'-'_search'),'[]'::jsonb) AS rows,
       (SELECT row_to_json(m) FROM card_metrics m) AS metrics FROM items`,
    params,
  )
  return page
}
