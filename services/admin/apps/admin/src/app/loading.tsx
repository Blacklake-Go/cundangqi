export default function Loading() {
  return (
    <div className="p-6 motion-safe:animate-pulse" role="status">
      <div className="rounded-lg bg-surface h-32 p-6">正在验证管理员会话…</div>
    </div>
  )
}
