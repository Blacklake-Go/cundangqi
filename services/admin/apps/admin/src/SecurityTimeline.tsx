'use client'

import type { DisableHistoryItem } from '@cundangqi/contracts'
import { display, type Row } from './Actions'

const severity: Record<string, { label: string; color: string }> = {
  critical: { label: '严重', color: 'bg-danger-container text-on-danger-container' },
  high: { label: '高危', color: 'bg-danger-container text-on-danger-container' },
  medium: { label: '中危', color: 'bg-warning-container text-on-warning-container' },
  low: { label: '低危', color: 'bg-surface-container-low text-on-surface-variant' },
}
const eventLabels: Record<string, string> = {
  login_anomaly: '登录异常告警',
  login_lockout: '登录失败锁定',
  device_blocked: '异常设备拦截',
  identity_conflict: '身份冲突',
  inactive_login_denied: '停用账号登录拦截',
  phone_bind_conflict: '手机号绑定冲突',
  admin_session_revoked: '管理端撤销会话',
  admin_sessions_revoked: '管理端全端撤销会话',
  account_disabled: '账号已禁用',
  account_restored: '账号已恢复',
  account_anonymized: '账号已匿名化',
}
const eventStatus: Record<string, string> = { resolved: '已处理', recorded: '已记录' }
const panel = 'min-w-0 bg-surface border border-border rounded-lg p-5 flex flex-col gap-4'
const muted = 'text-body-sm text-on-surface-variant'

export function SecurityTimeline({
  rows,
  history,
  current,
  size,
  total,
  onPage,
  inspect,
}: {
  rows: Row[]
  history: DisableHistoryItem[]
  current: number
  size: number
  total: number
  onPage: (page: number) => void
  inspect: (row: Row) => void
}) {
  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-4" data-ready="ADMIN-USER-005">
      <article className={panel + ' lg:col-span-7'}>
        <h2 className="font-title text-title-lg text-on-surface">安全事件时间线</h2>
        {rows.length === 0 && <p className={muted}>暂无安全事件</p>}
        {rows.length > 0 && (
          <ol className="flex flex-col gap-4 border-l-2 border-border pl-4 ml-2">
            {rows.map((row) => {
              const level = severity[String(row.等级)] ?? { label: '—', color: severity.low.color }
              const event = eventLabels[String(row.事件)] ?? display(row.事件)
              return (
                <li key={String(row.id)} className="flex flex-col gap-1">
                  <button
                    type="button"
                    className="flex flex-wrap items-center gap-2 text-left"
                    onClick={() => inspect(row)}
                  >
                    <span className={'px-2 py-0.5 rounded-full text-label-sm font-label ' + level.color}>
                      {level.label}
                    </span>
                    <span className="text-body-md text-on-surface font-medium break-all">
                      {display(row.用户)} {event}
                    </span>
                    <span className="text-label-md text-primary">查看</span>
                  </button>
                  <span className="font-mono text-mono-sm text-on-surface-variant">
                    {display(row.时间)} · {eventStatus[String(row.状态)] ?? '待处理'}
                  </span>
                </li>
              )
            })}
          </ol>
        )}
        {(current > 1 || total > size) && (
          <div className="flex flex-wrap gap-2 items-center">
            <button
              className="button"
              type="button"
              disabled={current <= 1}
              onClick={() => onPage(current - 1)}
            >
              上一页
            </button>
            <span className={muted}>第 {current} 页</span>
            <button
              className="button"
              type="button"
              disabled={current * size >= total}
              onClick={() => onPage(current + 1)}
            >
              下一页
            </button>
          </div>
        )}
      </article>
      <article className={panel + ' lg:col-span-5'}>
        <h2 className="font-title text-title-lg text-on-surface">近期账号禁用记录</h2>
        {!history.length && <p className={muted}>近 7 日暂无已执行的禁用</p>}
        <ul className="divide-y divide-border">
          {history.map((item) => (
            <li key={item.id} className="py-3 flex flex-col gap-1">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-mono text-mono-sm">{item.rootId}</span>
                <time className={muted} dateTime={item.executedAt}>
                  {display(item.executedAt)}
                </time>
              </div>
              <span className={muted + ' break-all'}>
                复核：{item.reviewNote ?? '—'} · 操作人：{item.operator}
              </span>
            </li>
          ))}
        </ul>
      </article>
    </section>
  )
}
