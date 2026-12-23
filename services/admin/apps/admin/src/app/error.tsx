'use client'
import Link from 'next/link'

export default function ErrorScreen({ reset }: { reset: () => void }) {
  return (
    <div role="alert" className="min-h-screen bg-background grid place-items-center p-6">
      <section className="w-full max-w-[400px] p-8 rounded-lg border border-border bg-surface flex flex-col gap-4 text-center">
        <h1 className="font-headline text-title-lg text-on-surface">管理员服务暂不可用</h1>
        <p className="text-body-sm text-on-surface-variant">
          连接后台接口超时或暂时中断，请稍后重试或重新登录。
        </p>
        <div className="flex items-center justify-center gap-3 pt-2">
          <button type="button" className="button primary" onClick={reset}>
            重新连接
          </button>
          <Link href="/look-login" className="button">
            返回登录
          </Link>
        </div>
      </section>
    </div>
  )
}
