'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { MacClientAssetUpload, MacClientConfig } from '@cundangqi/contracts'
import { Icon } from './primitives'

type Draft = Omit<MacClientConfig, 'updatedAt' | 'revision'>
type AssetFieldKey = 'wechatQrImageUrl' | 'websiteIconUrl' | 'wechatIconUrl' | 'iosIconUrl' | 'androidIconUrl'

const DEFAULT_DRAFT: Draft = {
  websiteUrl: 'https://todo.supdance.com',
  iosDownloadUrl: null,
  androidDownloadUrl: null,
  wechatQrImageUrl: null,
  wechatQrCaption: '微信扫一扫 · 打开「存档期」小程序',
  websiteIconUrl: null,
  wechatIconUrl: null,
  iosIconUrl: null,
  androidIconUrl: null,
}

const CLIENT_ASSET_PREFIX = '/api/v1/client/mac-client-config/assets/'
const ADMIN_ASSET_PREFIX = '/api/v1/admin/mac-client-config/assets/'

function toAdminPreviewUrl(raw: string | null): string | null {
  if (!raw) return null
  if (raw.startsWith(CLIENT_ASSET_PREFIX)) {
    return ADMIN_ASSET_PREFIX + raw.slice(CLIENT_ASSET_PREFIX.length)
  }
  return raw
}

function isSameOriginAsset(raw: string | null): boolean {
  return Boolean(raw && (raw.startsWith(CLIENT_ASSET_PREFIX) || raw.startsWith(ADMIN_ASSET_PREFIX)))
}

export function MacClientConfigPanel({
  value,
  pending,
  saving,
  canEdit,
  error,
  onSave,
  onUploadAsset,
}: {
  value?: MacClientConfig
  pending: boolean
  saving: boolean
  canEdit: boolean
  error?: string
  onSave: (draft: Draft & { revision: number; reason: string }) => Promise<void>
  onUploadAsset: (input: {
    contentType: 'image/png' | 'image/webp' | 'image/jpeg'
    dataBase64: string
  }) => Promise<MacClientAssetUpload>
}) {
  const [draft, setDraft] = useState<Draft>(DEFAULT_DRAFT)
  const [reason, setReason] = useState('')
  const [notice, setNotice] = useState('')
  const [saveError, setSaveError] = useState('')
  const [uploadingField, setUploadingField] = useState<AssetFieldKey | null>(null)
  const [previewFailed, setPreviewFailed] = useState<Partial<Record<AssetFieldKey, boolean>>>({})
  const fileInputs = useRef<Partial<Record<AssetFieldKey, HTMLInputElement | null>>>({})

  useEffect(() => {
    if (!value) return
    setDraft({
      websiteUrl: value.websiteUrl,
      iosDownloadUrl: value.iosDownloadUrl,
      androidDownloadUrl: value.androidDownloadUrl,
      wechatQrImageUrl: value.wechatQrImageUrl,
      wechatQrCaption: value.wechatQrCaption,
      websiteIconUrl: value.websiteIconUrl,
      wechatIconUrl: value.wechatIconUrl,
      iosIconUrl: value.iosIconUrl,
      androidIconUrl: value.androidIconUrl,
    })
    setPreviewFailed({})
  }, [value])

  async function handleUpload(field: AssetFieldKey, file: File) {
    if (!['image/png', 'image/webp', 'image/jpeg'].includes(file.type)) {
      setSaveError('仅支持上传 PNG、WebP 或 JPG 图片')
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      setSaveError('图片素材大小不能超过 2MB')
      return
    }
    setUploadingField(field)
    setSaveError('')
    setNotice('')
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('读取图片文件失败'))
        reader.readAsDataURL(file)
      })
      const uploaded = await onUploadAsset({
        contentType: file.type as 'image/png' | 'image/webp' | 'image/jpeg',
        dataBase64,
      })
      setPreviewFailed((current) => ({ ...current, [field]: false }))
      setDraft((current) => ({ ...current, [field]: uploaded.url }))
      setNotice('素材已上传并回填，请填写变更原因并保存生效')
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : '素材上传失败，请重试')
    } finally {
      setUploadingField(null)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice('')
    setSaveError('')
    try {
      await onSave({
        websiteUrl: draft.websiteUrl?.trim() || null,
        iosDownloadUrl: draft.iosDownloadUrl?.trim() || null,
        androidDownloadUrl: draft.androidDownloadUrl?.trim() || null,
        wechatQrImageUrl: draft.wechatQrImageUrl?.trim() || null,
        wechatQrCaption: draft.wechatQrCaption.trim() || DEFAULT_DRAFT.wechatQrCaption,
        websiteIconUrl: draft.websiteIconUrl?.trim() || null,
        wechatIconUrl: draft.wechatIconUrl?.trim() || null,
        iosIconUrl: draft.iosIconUrl?.trim() || null,
        androidIconUrl: draft.androidIconUrl?.trim() || null,
        revision: value?.revision ?? 0,
        reason: reason.trim(),
      })
      setReason('')
      setNotice('macOS 客户端链接与素材配置已保存，客户端重启或刷新后将自动生效')
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : '保存失败，请重试')
    }
  }

  const iconFields: { key: Exclude<AssetFieldKey, 'wechatQrImageUrl'>; title: string; fallbackIcon: string }[] = [
    { key: 'websiteIconUrl', title: '官网入口图标', fallbackIcon: 'language' },
    { key: 'wechatIconUrl', title: '微信小程序图标', fallbackIcon: 'chat' },
    { key: 'iosIconUrl', title: 'Apple (iOS) 图标', fallbackIcon: 'phone_iphone' },
    { key: 'androidIconUrl', title: 'Android 图标', fallbackIcon: 'android' },
  ]

  const qrPreviewSrc = toAdminPreviewUrl(draft.wechatQrImageUrl)
  const busy = saving || uploadingField !== null

  return (
    <section
      className="bg-surface border border-border rounded-lg overflow-hidden"
      aria-label="macOS 客户端快捷链接与素材配置"
    >
      <header className="px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-headline text-title-lg text-on-surface">macOS 客户端快捷链接与素材配置</h2>
          <p className="mt-1 text-body-sm text-on-surface-variant">
            管理 macOS 客户端左下角官网、微信小程序码及 iOS / Android 应用宝下载链接与图标素材，保存后实时下发生效。
          </p>
        </div>
        <span className="text-label-sm bg-surface-container text-on-surface-variant px-2.5 py-1 rounded-full">
          左下角入口 · 动态下发
        </span>
      </header>
      {pending ? (
        <p className="p-6 text-body-sm text-on-surface-variant" role="status">
          正在读取 macOS 客户端配置…
        </p>
      ) : error ? (
        <p className="p-6 text-body-sm text-danger" role="alert">
          {error}
        </p>
      ) : (
        <form onSubmit={submit} className="p-5 flex flex-col gap-5">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <article className="border border-border rounded-lg p-4 flex flex-col gap-3 min-w-0">
              <div>
                <h3 className="font-label text-label-lg text-on-surface">跳转与客户端下载链接</h3>
                <p className="mt-1 text-body-sm text-on-surface-variant">
                  仅允许无凭据的 HTTPS 地址。iOS / Android 应用宝链接留空时，客户端会自动保留入口并提示“即将上线”。
                </p>
              </div>
              <label className="flex flex-col gap-1.5 text-body-sm text-on-surface-variant">
                官网跳转地址
                <input
                  type="url"
                  inputMode="url"
                  className="w-full min-w-0 rounded border border-border bg-surface px-3 py-2 text-on-surface"
                  placeholder="https://todo.supdance.com"
                  value={draft.websiteUrl ?? ''}
                  disabled={!canEdit || busy}
                  onChange={(event) => setDraft((current) => ({ ...current, websiteUrl: event.currentTarget.value || null }))}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-body-sm text-on-surface-variant">
                Apple (iOS) 应用宝下载链接（App 开发中，留空预留）
                <input
                  type="url"
                  inputMode="url"
                  className="w-full min-w-0 rounded border border-border bg-surface px-3 py-2 text-on-surface"
                  placeholder="https://a.app.qq.com/o/simple.jsp?pkgname=...（留空则提示即将上线）"
                  value={draft.iosDownloadUrl ?? ''}
                  disabled={!canEdit || busy}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, iosDownloadUrl: event.currentTarget.value || null }))
                  }
                />
              </label>
              <label className="flex flex-col gap-1.5 text-body-sm text-on-surface-variant">
                Android 应用宝下载链接（App 开发中，留空预留）
                <input
                  type="url"
                  inputMode="url"
                  className="w-full min-w-0 rounded border border-border bg-surface px-3 py-2 text-on-surface"
                  placeholder="https://a.app.qq.com/o/simple.jsp?pkgname=...（留空则提示即将上线）"
                  value={draft.androidDownloadUrl ?? ''}
                  disabled={!canEdit || busy}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, androidDownloadUrl: event.currentTarget.value || null }))
                  }
                />
              </label>
            </article>

            <article className="border border-border rounded-lg p-4 flex flex-col gap-3 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-label text-label-lg text-on-surface">微信小程序二维码素材</h3>
                  <p className="mt-1 text-body-sm text-on-surface-variant">
                    用户点击或悬浮小程序图标时展示；留空则使用客户端内置的最新版小程序码。
                  </p>
                </div>
                <input
                  ref={(node) => {
                    fileInputs.current.wechatQrImageUrl = node
                  }}
                  type="file"
                  accept="image/png,image/webp,image/jpeg"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) void handleUpload('wechatQrImageUrl', file)
                  }}
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    className="button"
                    disabled={!canEdit || busy}
                    onClick={() => fileInputs.current.wechatQrImageUrl?.click()}
                  >
                    <Icon name={uploadingField === 'wechatQrImageUrl' ? 'progress_activity' : 'photo_library'} size={16} />
                    {uploadingField === 'wechatQrImageUrl' ? '上传中…' : '上传二维码'}
                  </button>
                  {draft.wechatQrImageUrl && (
                    <button
                      type="button"
                      className="button"
                      disabled={!canEdit || busy}
                      onClick={() => {
                        setPreviewFailed((current) => ({ ...current, wechatQrImageUrl: false }))
                        setDraft((current) => ({ ...current, wechatQrImageUrl: null }))
                      }}
                    >
                      恢复内置
                    </button>
                  )}
                </div>
              </div>
              <label className="flex flex-col gap-1.5 text-body-sm text-on-surface-variant">
                二维码图片地址（已上传路径或 HTTPS 图片地址）
                <input
                  type="text"
                  className="w-full min-w-0 rounded border border-border bg-surface px-3 py-2 text-on-surface font-mono text-mono-sm"
                  placeholder="留空使用客户端内置小程序码，或上传/粘贴 HTTPS 地址"
                  value={draft.wechatQrImageUrl ?? ''}
                  disabled={!canEdit || busy}
                  onChange={(event) => {
                    const nextVal = event.currentTarget.value || null
                    setPreviewFailed((current) => ({ ...current, wechatQrImageUrl: false }))
                    setDraft((current) => ({ ...current, wechatQrImageUrl: nextVal }))
                  }}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-body-sm text-on-surface-variant">
                悬浮二维码下方说明文案
                <input
                  type="text"
                  maxLength={120}
                  className="w-full min-w-0 rounded border border-border bg-surface px-3 py-2 text-on-surface"
                  placeholder={DEFAULT_DRAFT.wechatQrCaption}
                  value={draft.wechatQrCaption}
                  disabled={!canEdit || busy}
                  onChange={(event) => setDraft((current) => ({ ...current, wechatQrCaption: event.currentTarget.value }))}
                />
              </label>
              <div className="min-h-36 rounded border border-border bg-surface-container-low p-3 flex items-center justify-center overflow-hidden">
                {qrPreviewSrc && isSameOriginAsset(draft.wechatQrImageUrl) && !previewFailed.wechatQrImageUrl ? (
                  <img
                    src={qrPreviewSrc}
                    alt="微信小程序二维码预览"
                    className="max-h-40 max-w-full object-contain rounded"
                    onError={() => setPreviewFailed((current) => ({ ...current, wechatQrImageUrl: true }))}
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1.5 text-center text-on-surface-variant text-body-sm">
                    <Icon name="image" size={26} />
                    <span>
                      {draft.wechatQrImageUrl
                        ? isSameOriginAsset(draft.wechatQrImageUrl)
                          ? '二维码预览加载失败，请重新上传'
                          : '已填外部 HTTPS 二维码地址（受管理台安全策略限制不外链预览，macOS 客户端可直接加载）'
                        : '当前使用 macOS 客户端内置小程序码'}
                    </span>
                  </div>
                )}
              </div>
            </article>
          </div>

          <div className="border border-border rounded-lg p-4 flex flex-col gap-3">
            <div>
              <h3 className="font-label text-label-lg text-on-surface">入口图标素材（可选）</h3>
              <p className="mt-1 text-body-sm text-on-surface-variant">
                留空则沿用客户端内置矢量图标；可上传 PNG/WebP/JPG 或填写 HTTPS 图标地址进行替换。
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {iconFields.map(({ key, title, fallbackIcon }) => {
                const rawUrl = draft[key]
                const previewUrl = toAdminPreviewUrl(rawUrl)
                const canInlinePreview = Boolean(previewUrl && isSameOriginAsset(rawUrl) && !previewFailed[key])
                return (
                  <div key={key} className="border border-border rounded-lg p-3 flex flex-col gap-2.5 min-w-0 bg-surface-container-low/40">
                    <div className="flex items-center gap-2.5">
                      <span className="h-9 w-9 rounded border border-border bg-surface flex items-center justify-center shrink-0 overflow-hidden text-on-surface-variant">
                        {canInlinePreview ? (
                          <img
                            src={previewUrl ?? undefined}
                            alt={title + '预览'}
                            className="h-6 w-6 object-contain"
                            onError={() => setPreviewFailed((current) => ({ ...current, [key]: true }))}
                          />
                        ) : (
                          <Icon name={fallbackIcon} size={18} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-label text-label-md text-on-surface truncate">{title}</div>
                        <div className="text-label-sm text-on-surface-variant truncate">
                          {rawUrl ? '自定义素材' : '内置默认图标'}
                        </div>
                      </div>
                    </div>
                    <input
                      ref={(node) => {
                        fileInputs.current[key] = node
                      }}
                      type="file"
                      accept="image/png,image/webp,image/jpeg"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0]
                        event.target.value = ''
                        if (file) void handleUpload(key, file)
                      }}
                    />
                    <input
                      type="text"
                      aria-label={title + '地址'}
                      className="w-full min-w-0 rounded border border-border bg-surface px-2.5 py-1.5 text-mono-sm font-mono text-on-surface"
                      placeholder="留空使用默认图标"
                      value={rawUrl ?? ''}
                      disabled={!canEdit || busy}
                      onChange={(event) => {
                        const nextVal = event.currentTarget.value || null
                        setPreviewFailed((current) => ({ ...current, [key]: false }))
                        setDraft((current) => ({ ...current, [key]: nextVal }))
                      }}
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className="button text-label-sm"
                        disabled={!canEdit || busy}
                        onClick={() => fileInputs.current[key]?.click()}
                      >
                        {uploadingField === key ? '上传中…' : '上传图片'}
                      </button>
                      {rawUrl && (
                        <button
                          type="button"
                          className="button text-label-sm"
                          disabled={!canEdit || busy}
                          onClick={() => {
                            setPreviewFailed((current) => ({ ...current, [key]: false }))
                            setDraft((current) => ({ ...current, [key]: null }))
                          }}
                        >
                          恢复默认
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <label className="flex flex-col gap-1.5 text-body-sm text-on-surface-variant">
            变更原因
            <input
              className="w-full rounded border border-border bg-surface px-3 py-2 text-on-surface"
              value={reason}
              minLength={3}
              maxLength={500}
              required
              disabled={!canEdit || busy}
              placeholder="例如：更新应用宝 iOS/Android 下载链接或替换小程序二维码"
              onChange={(event) => setReason(event.currentTarget.value)}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="button primary" disabled={!canEdit || busy || reason.trim().length < 3}>
              <Icon name={saving ? 'progress_activity' : 'save'} />
              {saving ? '保存中…' : '保存 Mac 客户端配置'}
            </button>
            {!canEdit && <span className="text-body-sm text-on-surface-variant">当前账号仅可查看</span>}
            {notice && (
              <span role="status" className="text-body-sm text-success">
                {notice}
              </span>
            )}
            {saveError && (
              <span role="alert" className="text-body-sm text-danger">
                {saveError}
              </span>
            )}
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
