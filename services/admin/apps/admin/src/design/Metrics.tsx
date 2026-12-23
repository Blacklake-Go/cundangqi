'use client'

import Link from 'next/link'
import { useState } from 'react'
import { formatPlatform, type DesignProps } from './primitives'
import { prototype } from './metadata'

type Metrics = NonNullable<DesignProps['metrics']>
type Card = NonNullable<ReturnType<typeof prototype>>['cards'][number]
type Value = string | number | undefined

const financeNotes: Record<string, string> = {
  合作总报价: '按合作报价独立统计，不计入实收',
  应收金额: '已确认的约定应收总额',
  实际到账: '已确认收款记录',
  待收款: '尚未收回的应收余额',
  已确认差额调整: '仅计入已批准的调整',
  总支出: '仅统计实际支出',
  净现金流: '按实际资金流水口径计算，不含未到账应收款',
}
const dashboardTags: Record<string, string> = {
  用户总数: '去重',
  今日新增: '今日',
  DAU: '日活',
  MAU: '月活',
  今日新增档期: '今日',
  待处理商务跟进: '跟进中',
  待收款业务余额: '待收',
  待处理工单: '待处理',
}
const dashboardNotes: Record<string, string> = {
  用户总数: '统一身份 · 跨端去重',
  今日新增: '今日首次注册',
  DAU: '按会话创建时间去重',
  MAU: '近 30 日去重活跃',
  今日新增档期: '今日创建',
  待处理商务跟进: '含报价待确认',
  待收款业务余额: '应收未收 · 非实际收入',
  待处理工单: '尚未处理完成',
}
const scopedDashboardNotes: Record<string, string> = {
  用户总数: '已绑定该端用户',
  今日新增: '今日首次在该端注册',
  DAU: '按该端会话去重',
  MAU: '近 30 日该端去重活跃',
  今日新增档期: '该端用户今日创建',
  待处理商务跟进: '该端用户含报价待确认',
  待收款业务余额: '全平台汇总 · 非实际收入',
  待处理工单: '全平台未完成工单',
}
const scopedDashboardTags: Record<string, string> = {
  用户总数: '分端',
  今日新增: '今日',
  DAU: '分端',
  MAU: '分端',
  今日新增档期: '今日',
  待处理商务跟进: '跟进中',
  待收款业务余额: '全平台',
  待处理工单: '全平台',
}

function format(value: Value, money = false, currency = 'CNY') {
  if (value === undefined || value === '') return '—'
  if (money && /^-?\d+(\.\d+)?$/.test(String(value))) {
    const [amount, fraction] = String(value).split('.')
    return (
      (amount.startsWith('-') ? '-' : '') +
      (currency === 'CNY' ? '¥' : currency + ' ') +
      amount.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
      (fraction ? '.' + fraction : '')
    )
  }
  return typeof value === 'number' ? value.toLocaleString('zh-CN') : value
}

function MetricIcon({ card }: { card: Card }) {
  if (!card.icon) return null
  const icon = (
    <span className={card.iconClass} aria-hidden="true">
      {card.icon}
    </span>
  )
  return card.iconWrap ? <span className={card.iconWrap}>{icon}</span> : icon
}

export function MetricCards({
  page,
  allowedPages,
  metrics = {},
  onFilter,
  disabledFilters,
  activeFilter,
  currency,
  total,
  period,
  channel,
}: Pick<
  DesignProps,
  | 'page'
  | 'allowedPages'
  | 'metrics'
  | 'onFilter'
  | 'activeFilter'
  | 'total'
  | 'period'
  | 'disabledFilters'
  | 'channel'
> & {
  currency: string
}) {
  const spec = prototype(page.id)
  if (!spec?.cards.length) return null
  const dashboard = page.id === 'ADMIN-DASH-001'
  const finance = page.id === 'ADMIN-FIN-001'
  const notes = dashboard
    ? channel
      ? scopedDashboardNotes
      : dashboardNotes
    : finance
      ? financeNotes
      : {}
  const tags = dashboard && channel ? scopedDashboardTags : dashboardTags
  return (
    <section aria-label="核心统计指标" className={spec.grid}>
      {spec.cards.map((card, index) => {
        const filteredTotal = card.key.startsWith('全部') || card.key === '目标 AI 平台'
        const metricKey =
          page.id === 'ADMIN-AG-010' && card.key === '7日总调用次数'
            ? (({ today: '今日总调用次数', '30d': '30日总调用次数' } as Record<string, string>)[
                period ?? ''
              ] ?? card.key)
            : card.key
        const metric = metrics[metricKey] ?? (filteredTotal ? total : undefined)
        const display = (
          <div className={card.valueClass + ' break-words'}>
            {format(metric, finance || card.key === '待收款业务余额', finance ? currency : 'CNY')}
          </div>
        )
        const icon = <MetricIcon card={card} />
        const pageLink = allowedPages.find((p) => p.id === card.to)
        const title = (
          <span className={'block ' + card.titleClass} title={filteredTotal ? '当前查询结果总数' : undefined}>
            {dashboard && channel && card.key === '用户总数'
              ? `用户总数（${formatPlatform(channel)}）`
              : metricKey === card.key
                ? card.title
                : metricKey}
          </span>
        )
        if (card.filter) {
          const selected = index === 0 ? !activeFilter : activeFilter === card.title
          const shape = card.shell
            .replace(/\bborder-2\b/g, 'border')
            .replace('border-primary ', 'border-border ')
          return (
            <button
              type="button"
              key={card.key}
              disabled={!onFilter || Boolean(disabledFilters?.[card.title])}
              aria-pressed={selected}
              title={disabledFilters?.[card.title] ?? (onFilter ? undefined : '当前数据源不支持此筛选')}
              className={selected ? shape.replace('border border-border', 'border-2 border-primary') : shape}
              onClick={() => onFilter?.(index === 0 ? '' : card.title)}
            >
              {card.icon ? (
                <>
                  <div>
                    {title}
                    {display}
                  </div>
                  {icon}
                </>
              ) : (
                <>
                  {title}
                  {display}
                </>
              )}
            </button>
          )
        }
        const note =
          metric === undefined
            ? (metrics[metricKey + ':说明'] ?? '暂无数据')
            : (notes[card.key] ?? metrics[metricKey + ':说明'] ?? (filteredTotal ? '当前查询结果' : null))
        const content = (
          <>
            <div className="flex items-center justify-between gap-2 text-on-surface-variant">
              {title}
              {icon}
            </div>
            {display}
            {note && (
              <div className="text-body-sm text-on-surface-variant flex gap-2 items-center">
                {dashboard && metric !== undefined && (
                  <span
                    className={
                      'inline-flex items-center px-2 py-0.5 rounded-full text-label-sm whitespace-nowrap ' +
                      (index === 7
                        ? 'bg-danger-container text-on-danger-container'
                        : index === 6
                          ? 'bg-info-container text-on-info-container'
                          : index === 5
                            ? 'bg-warning-container text-on-warning-container'
                            : 'bg-success-container text-on-success-container')
                    }
                  >
                    {tags[card.key]}
                  </span>
                )}
                {note}
              </div>
            )}
          </>
        )
        return pageLink ? (
          <Link key={card.key} prefetch={false} href={pageLink.path} className={card.shell}>
            {content}
          </Link>
        ) : (
          <article key={card.key} className={card.shell}>
            {content}
          </article>
        )
      })}
    </section>
  )
}

const chartTypes = { 新增: '用户增长', 活跃: '活跃趋势', 档期: '档期创建' }
const chartNote = {
  新增: '每日新增用户（单位：人）',
  活跃: '按会话去重的活跃用户（单位：人）',
  档期: '每日新建档期（单位：条）',
}
const box = 'bg-surface border border-border rounded-lg p-5 flex flex-col gap-4 min-w-0'
const title = 'font-title text-title-lg text-on-surface'
const subtitle = 'font-body text-body-sm text-on-surface-variant'
const platformLabels = ['微信小程序', 'Web', 'iOS', 'Android']
const platformKeys = ['wechat_miniprogram', 'web', 'ios', 'android']
const platformColors = ['bg-primary', 'bg-info', 'bg-success', 'bg-warning']

function TrendChart({ metrics, channel }: { metrics: Metrics; channel?: string }) {
  const [selection, setSelection] = useState<keyof typeof chartTypes>('新增')
  const series = Object.keys(metrics)
    .filter((k) => k.startsWith(selection + ':') && /^.+:\d{4}-\d{2}-\d{2}$/.test(k))
    .sort()
    .slice(-7)
    .map((k) => ({ date: k.split(':')[1], value: Number(metrics[k]) }))
    .filter((p) => Number.isFinite(p.value) && p.value >= 0)
  const peak = Math.max(1, ...series.map((p) => p.value))
  return (
    <article className={box + ' lg:col-span-7'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={title}>核心业务与活跃趋势</h2>
          <p className={subtitle}>
            {channel
              ? `近 7 日 · ${formatPlatform(channel)}${chartNote[selection]}`
              : '近 7 日' + chartNote[selection]}
          </p>
        </div>
        <div
          role="group"
          aria-label="趋势指标"
          className="flex flex-wrap sm:inline-flex sm:flex-nowrap max-w-full items-center p-1 rounded bg-surface-container-low"
        >
          {(Object.keys(chartTypes) as Array<keyof typeof chartTypes>).map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={type === selection}
              onClick={() => setSelection(type)}
              className={`px-2.5 py-1 rounded text-label-md whitespace-nowrap ${type === selection ? 'bg-surface text-on-surface shadow-sm' : 'text-on-surface-variant hover:text-on-surface'}`}
            >
              {chartTypes[type]}
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 flex flex-col justify-end pt-4">
        {series.length === 0 ? (
          <div className="h-48 flex items-center justify-center text-on-surface-variant text-body-sm">
            暂无趋势数据
          </div>
        ) : (
          <div
            className="flex items-end gap-2 h-48 border-b border-border px-2"
            aria-label={chartTypes[selection]}
          >
            {series.map(({ date, value }, index) => (
              <div
                key={date}
                className="relative flex flex-col items-center gap-2 h-full min-w-0 flex-1 justify-end group"
                title={date + ' · ' + value}
                aria-label={date + ' · ' + value}
              >
                <span
                  className={
                    'font-label text-label-sm text-on-surface tabular-nums ' +
                    (series.length > 12
                      ? 'sr-only group-hover:not-sr-only'
                      : index !== series.length - 1 && value === 0
                        ? 'opacity-0 group-hover:opacity-100'
                        : '')
                  }
                >
                  {format(value)}
                </span>
                <div
                  className={`w-full max-w-[36px] rounded-t transition-colors ${index === series.length - 1 || value === peak ? 'bg-primary' : 'bg-primary-light hover:bg-primary'}`}
                  style={{ height: (value / peak) * 84 + '%' }}
                />
              </div>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2 pt-2 px-2 text-center">
          {series.map(({ date }, index) => (
            <span
              key={date}
              className="min-w-0 flex-1 text-label-sm text-on-surface-variant tabular-nums whitespace-nowrap"
            >
              {index % Math.ceil(series.length / 8) === 0 ? (
                <span className={series.length >= 6 && index % 2 === 1 ? 'hidden sm:inline' : undefined}>
                  {date.slice(5).replace('-', '/')}
                </span>
              ) : (
                ''
              )}
            </span>
          ))}
        </div>
      </div>
    </article>
  )
}

export function PlatformBars({
  metrics,
  labels = platformLabels,
  heading = '多端用户分布',
  activeChannel,
}: {
  metrics: Metrics
  labels?: string[]
  heading?: string
  activeChannel?: string
}) {
  const total = labels.reduce((n, label) => n + Number(metrics[label] ?? 0), 0)
  return (
    <article className={box}>
      <div className="flex items-center justify-between gap-2">
        <h2 className={title}>{heading}</h2>
        {metrics['双端绑定率'] !== undefined && (
          <span className="font-label text-label-sm text-on-surface-variant">
            双端绑定率 {metrics['双端绑定率']}
          </span>
        )}
      </div>
      <div className="flex flex-col gap-2.5">
        {labels.map((label, index) => {
          const count = metrics[label]
          const pct = count === undefined || !(total > 0) ? null : (Number(count) / total) * 100
          const selected = Boolean(activeChannel && labels === platformLabels && platformKeys[index] === activeChannel)
          const dimmed = Boolean(activeChannel && labels === platformLabels && !selected)
          return (
            <div
              className={`flex flex-col gap-1 transition-opacity ${
                selected ? 'rounded bg-surface-container-low px-2 py-1.5 -mx-2 ring-1 ring-primary/30' : ''
              } ${dimmed ? 'opacity-55' : ''}`}
              key={label}
            >
              <div className="flex items-center justify-between gap-2 text-body-sm">
                <span
                  className={`truncate ${selected ? 'text-primary font-medium' : 'text-on-surface-variant'}`}
                >
                  {label}
                </span>
                <span className="text-on-surface tabular-nums">
                  {format(count)}
                  {pct !== null ? ' · ' + pct.toFixed(1) + '%' : ''}
                </span>
              </div>
              <div className="h-1.5 bg-surface-container rounded-full overflow-hidden">
                {pct !== null && (
                  <div
                    className={'h-full rounded-full ' + platformColors[index % platformColors.length]}
                    style={{ width: pct + '%' }}
                  />
                )}
              </div>
            </div>
          )
        })}
        {!labels.length && <p className={subtitle}>暂无数据</p>}
      </div>
    </article>
  )
}

export function Dashboard({ metrics = {}, channel }: { metrics?: Metrics; channel?: string }) {
  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      <TrendChart metrics={metrics} channel={channel} />
      <div className="lg:col-span-5 flex flex-col gap-4">
        <PlatformBars metrics={metrics} activeChannel={channel} />
        <article className={box}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className={title + ' whitespace-nowrap'}>财务业务统计（CNY）</h2>
            <span className="font-label text-label-sm px-2 py-0.5 rounded bg-surface-container text-on-surface-variant whitespace-nowrap shrink-0">
              {channel ? '全平台 · 口径严格分离' : '口径严格分离'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {['合作总报价', '实际到账'].map((label, index) => (
              <div key={label} className="p-3 rounded bg-surface-container-low border border-border">
                <div className={subtitle}>{label}</div>
                <div
                  className={`font-headline text-headline-md tabular-nums break-words ${index ? 'text-on-success-container' : 'text-on-surface'}`}
                >
                  {format(metrics[label], true)}
                </div>
              </div>
            ))}
          </div>
        </article>
      </div>
    </section>
  )
}

type Growth = NonNullable<DesignProps['growth']>

export function GrowthChart({ trend }: Pick<Growth, 'trend'>) {
  const data = trend.map(({ date, miniProgram, web, mobile, unknown }) => ({
    date,
    values: [miniProgram, web, mobile, unknown],
    total: miniProgram + web + mobile + unknown,
  }))
  const peak = Math.max(1, ...data.map((d) => d.total))
  const names = ['微信小程序', 'Web 端', 'iOS / Android', '未知平台']
  const noRegistrations = !data.some((day) => day.total)
  return (
    <article className={box + ' lg:col-span-2'}>
      <header>
        <h2 className={title}>每日新增注册趋势（按首次触达端拆分）</h2>
        <p className={subtitle}>自然日 00:00–23:59（Asia/Shanghai）· 按首次注册平台统计</p>
        <div className="mt-2 flex gap-4 flex-wrap">
          {names.map((name, index) =>
            index !== 3 || data.some((d) => d.values[3]) ? (
              <span key={name} className="inline-flex items-center gap-1 font-label text-label-sm">
                <span className={'w-2 h-2 rounded-full ' + platformColors[index]} />
                {name}
              </span>
            ) : null,
          )}
        </div>
      </header>
      <div className="relative flex gap-px items-end h-56 border-b border-border pb-1">
        {noRegistrations && (
          <div className={subtitle + ' absolute inset-x-0 top-1/2 text-center'}>暂无新增注册记录</div>
        )}
        {data.map(({ date, values, total }, index) => {
          const label = date + ' · ' + values.map((v, i) => names[i] + ' ' + format(v)).join(' · ')
          return (
            <div
              key={date}
              className="min-w-0 flex-1 h-full flex flex-col justify-end items-center group"
              data-growth-day={date}
              title={label}
              aria-label={label}
            >
              <span className="text-label-sm opacity-0 group-hover:opacity-100">
                {total ? format(total) : ''}
              </span>
              <div
                className="flex w-full max-w-24 flex-col-reverse rounded-t-sm overflow-hidden"
                style={{ height: (total / peak) * 84 + '%' }}
              >
                {values.map(
                  (value, i) =>
                    value > 0 && (
                      <div
                        key={i}
                        className={'border-t border-white ' + platformColors[i]}
                        style={{ height: (value / total) * 100 + '%' }}
                      />
                    ),
                )}
              </div>
              <span className="text-label-sm text-on-surface-variant tabular-nums mt-2 whitespace-nowrap h-3.5">
                {index % Math.ceil(data.length / 8) === 0 ? date.slice(5).replace('-', '/') : ''}
              </span>
            </div>
          )
        })}
      </div>
      <footer className={subtitle}>
        统计区间：{trend.at(0)?.date} 至 {trend.at(-1)?.date}
      </footer>
    </article>
  )
}

export function GrowthOccupations({
  occupations,
  population,
}: Pick<Growth, 'occupations'> & { population: number }) {
  return (
    <article className={box}>
      <h2 className={title}>职业身份分布（新注册）</h2>
      {occupations.map(({ label, count }, index) => {
        const percent = population > 0 ? (100 * count) / population : 0
        return (
          <div key={label}>
            <div className="flex justify-between gap-2 text-body-sm mb-1">
              <span>{label}</span>
              <span className="font-mono tabular-nums" title={`${count} 人`}>
                {percent.toFixed(1)}%
              </span>
            </div>
            <div className="h-2 rounded-full bg-surface-container overflow-hidden">
              <div
                className={'h-full rounded-full ' + platformColors[index % platformColors.length]}
                style={{ width: percent + '%' }}
              />
            </div>
          </div>
        )
      })}
      {!occupations.length && <p className={subtitle}>暂无新注册用户</p>}
    </article>
  )
}
