'use client'

import { useEffect, useState, type FormEvent } from 'react'
import type { AppShareCovers } from '@cundangqi/contracts'
import { Icon } from './primitives'

type Draft = Pick<AppShareCovers, 'friendImageUrl' | 'timelineImageUrl'>

export function AppShareCoversPanel({
  value,
  pending,
  saving,
  canEdit,
  error,
  onSave,
}: {
  value?: AppShareCovers
  pending: boolean
  saving: boolean
  canEdit: boolean
  error?: string
  onSave: (draft: Draft & { revision: number; reason: string }) => Promise<void>
}) {
  const [draft, setDraft] = useState<Draft>({ friendImageUrl: null, timelineImageUrl: null })
  const [previewFailed, setPreviewFailed] = useState<Partial<Record<keyof Draft, boolean>>>({})
  const [reason, setReason] = useState('')
  const [notice, setNotice] = useState('')
  const [saveError, setSaveError] = useState('')
  useEffect(() => {
    if (value) setDraft({ friendImageUrl: value.friendImageUrl, timelineImageUrl: value.timelineImageUrl })
  }, [value])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice('')
    setSaveError('')
    try {
      await onSave({ ...draft, revision: value?.revision ?? 0, reason })
      setReason('')
      setNotice('分享封面配置已保存')
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : '保存失败，请重试')
    }
  }

  const fields: [keyof Draft, string, string][] = [
    ['friendImageUrl', '分享给个人（好友转发）', '微信好友聊天卡片显示的封面图'],
    ['timelineImageUrl', '分享到朋友圈', '朋友圈分享卡片显示的封面图'],
  ]

  return (
    <section className="bg-surface border border-border rounded-lg overflow-hidden" aria-label="小程序分享封面管理">
      <header className="px-5 py-4 border-b border-border">
        <h2 className="font-headline text-title-lg text-on-surface">微信小程序分享封面</h2>
        <p className="mt-1 text-body-sm text-on-surface-variant">
          配置好友转发和朋友圈各自使用的图片。留空时，小程序继续使用内置封面。
        </p>
      </header>
      {pending ? (
        <p className="p-6 text-body-sm text-on-surface-variant" role="status">正在读取封面配置…</p>
      ) : error ? (
        <p className="p-6 text-body-sm text-danger" role="alert">{error}</p>
      ) : (
        <form onSubmit={submit} className="p-5 flex flex-col gap-5">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {fields.map(([key, title, description]) => (
              <article key={key} className="border border-border rounded-lg p-4 flex flex-col gap-3 min-w-0">
                <div>
                  <h3 className="font-label text-label-lg text-on-surface">{title}</h3>
                  <p className="mt-1 text-body-sm text-on-surface-variant">{description}；请用小程序合法域名下长期公开的 HTTPS 图片地址，不要带临时签名或令牌。</p>
                </div>
                <label className="flex flex-col gap-1.5 text-body-sm text-on-surface-variant">
                  HTTPS 图片地址
                  <input
                    type="url"
                    inputMode="url"
                    autoComplete="url"
                    className="w-full min-w-0 rounded border border-border bg-surface px-3 py-2 text-on-surface"
                    placeholder="https://example.com/share-cover.jpg"
                    value={draft[key] ?? ''}
                    disabled={!canEdit || saving}
                    onChange={(event) => {
                      const value = event.currentTarget.value || null
                      setPreviewFailed((current) => ({ ...current, [key]: false }))
                      setDraft((current) => ({ ...current, [key]: value }))
                    }}
                  />
                </label>
                <div className="min-h-40 rounded border border-border bg-surface-container-low flex items-center justify-center overflow-hidden">
                  {draft[key] && !previewFailed[key] ? (
                    <img
                      src={draft[key] ?? undefined}
                      alt={title + '预览'}
                      className="max-h-64 max-w-full object-contain"
                      onError={() => setPreviewFailed((current) => ({ ...current, [key]: true }))}
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-on-surface-variant text-body-sm">
                      <Icon name="image" size={28} />
                      {draft[key] ? '预览暂不可用，请检查图片地址' : '使用小程序内置封面'}
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
          <label className="flex flex-col gap-1.5 text-body-sm text-on-surface-variant">
            变更原因
            <input
              className="w-full rounded border border-border bg-surface px-3 py-2 text-on-surface"
              value={reason}
              minLength={3}
              maxLength={500}
              required
              disabled={!canEdit || saving}
              placeholder="说明此次封面调整原因"
              onChange={(event) => setReason(event.currentTarget.value)}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="button primary" disabled={!canEdit || saving || reason.trim().length < 3}>
              <Icon name={saving ? 'progress_activity' : 'save'} />
              {saving ? '保存中…' : '保存封面配置'}
            </button>
            {!canEdit && <span className="text-body-sm text-on-surface-variant">当前账号仅可查看</span>}
            {notice && <span role="status" className="text-body-sm text-success">{notice}</span>}
            {saveError && <span role="alert" className="text-body-sm text-danger">{saveError}</span>}
            {value?.updatedAt && (
              <span className="ml-auto text-body-sm text-on-surface-variant">
                最近更新：{new Date(value.updatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}
              </span>
            )}
          </div>
        </form>
      )}
    </section>
  )
}
