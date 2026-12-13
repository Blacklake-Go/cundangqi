import type { DataSource } from 'typeorm'
import {
  cardList,
  coreQuery,
  countCards,
  paginateCardRows,
  permitPage,
  type Actor,
  type Page,
  type Query,
} from './policy'
import { dashboardQueueCards, pendingApprovals } from './read'
import { accountReviewView, canReadAccountReviews } from './v3-security'
import {
  canReadReconciliationDifferences,
  reconciliationDifferencesView,
} from './v3-reconciliation-differences'

const format = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`
const localQueue = `SELECT id,to_char(_order AT TIME ZONE 'UTC',${format}) AS _order,
  "模块","操作","状态",to_char("时间" AT TIME ZONE 'UTC',${format}) AS "时间",
  'Admin 审批' AS "来源",NULL::text AS "Root ID" FROM (${pendingApprovals}) a`

type QueueActor = Actor & { canAccess: (page: string) => boolean }
type Sources = { exportSource: string; financeSource: string | null; releaseAudience: string }

async function readNativeQueue(db: DataSource, q: Query, actor: QueueActor): Promise<Page> {
  return db.transaction('REPEATABLE READ', async (tx) => {
    await tx.query('SET TRANSACTION READ ONLY')
    const sources: string[] = []
    const privacy = actor.canAccess('ADMIN-USER-006')
    const deletion = actor.canAccess('ADMIN-USER-007')
    if (privacy || deletion)
      sources.push(`SELECT p.id,p.created_at,'privacy' AS module,p.status,
      CASE p.kind WHEN 'deletion' THEN '注销申请' ELSE 'export' END AS action,u.root_code::text AS root_id
      FROM public.privacy_requests p JOIN public.users u ON u.id=p.user_id
      WHERE ($1::boolean AND p.kind='export' AND p.status IN ('pending','approved'))
        OR ($2::boolean AND p.kind='deletion' AND p.status='pending')`)
    const disabledFilters: Record<string, string> = {
      工单与财务异常: 'V3 工单与财务异常尚未接入待办',
    }
    if (actor.canAccess('ADMIN-FIN-005') && (await canReadReconciliationDifferences(tx))) {
      sources.push(`SELECT id,created_at,'finance' AS module,'pending' AS status,'对账差异' AS action,root_id
        FROM ${reconciliationDifferencesView}`)
      delete disabledFilters.工单与财务异常
    }
    if (actor.canAccess('ADMIN-USER-009')) {
      if (await canReadAccountReviews(tx))
        sources.push(`SELECT id,requested_at AS created_at,'security' AS module,status,'账号安全事件' AS action,root_id
          FROM ${accountReviewView} WHERE status='pending'`)
      else disabledFilters.账号安全事件 = '当前 V3 库尚未启用账户复核投影'
    }
    if (!sources.length) return { rows: [], total: 0, metrics: {}, disabledFilters }
    const sql = `SELECT id,to_char(created_at AT TIME ZONE 'UTC',${format}) AS _order,
      module AS "模块",action AS "操作",status AS "状态",to_char(created_at AT TIME ZONE 'UTC',${format}) AS "时间",
      'V3 原生' AS "来源",root_id AS "Root ID" FROM (${sources.join(' UNION ALL ')}) work`
    // The prefix through the requested end is sufficient when merging identical sort orders.
    const page = await cardList(
      tx,
      sql,
      privacy || deletion ? [privacy, deletion] : [],
      { ...q, page: 1, pageSize: q.page * q.pageSize },
      dashboardQueueCards,
      'C',
    )
    return { ...page, disabledFilters }
  })
}

export async function readV3DashboardQueue(
  admin: DataSource,
  v3: DataSource,
  input: Query,
  actor: QueueActor,
  scopes: Sources,
): Promise<Page> {
  permitPage(actor, 'ADMIN-DASH-002')
  const q = coreQuery.parse(input)
  const native = await readNativeQueue(v3, q, actor)
  return admin.transaction('REPEATABLE READ', async (tx) => {
    await tx.query('SET TRANSACTION READ ONLY')
    const params = [
      actor.id,
      actor.permissions,
      actor.approvalActions ?? [],
      scopes.exportSource,
      scopes.financeSource,
      scopes.releaseAudience,
    ]
    const localCounts = await countCards(tx, localQueue, params, dashboardQueueCards)
    const merged = await paginateCardRows(
      tx,
      `${localQueue}
      UNION ALL SELECT id,"时间","模块","操作","状态","时间","来源","Root ID"
      FROM jsonb_to_recordset($7::jsonb) AS work(id uuid,"模块" text,"操作" text,"状态" text,"时间" text,"来源" text,"Root ID" text)`,
      [...params, JSON.stringify(native.rows)],
      q,
      dashboardQueueCards,
      'C',
    )
    return {
      ...merged,
      total: merged.total + native.total - native.rows.length,
      disabledFilters: native.disabledFilters,
      metrics: Object.fromEntries(
        Object.entries(localCounts)
          .filter(([name]) => !native.disabledFilters?.[name])
          .map(([name, total]) => [name, total + Number(native.metrics?.[name] ?? 0)]),
      ),
    }
  })
}
