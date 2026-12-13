'use client'
export default function ErrorScreen({ reset }: { reset: () => void }) {
  return (
    <div role="alert" className="grid place-content-center gap-4 min-h-screen">
      管理员服务暂不可用
      <button className="button primary" onClick={reset}>
        重新连接
      </button>
    </div>
  )
}
