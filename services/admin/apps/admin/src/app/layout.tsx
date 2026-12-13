import '../design/design.css'
import './ui.css'
import type { ReactNode } from 'react'
import { colors } from '@cundangqi/design-tokens'
export const metadata = { title: '存档期 Admin', robots: { index: false, follow: false } }
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body style={{ '--brand': colors.primary } as React.CSSProperties}>{children}</body>
    </html>
  )
}
