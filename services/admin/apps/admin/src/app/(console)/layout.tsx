import type { ReactNode } from 'react'
import ConsoleQueryProvider from '../../ConsoleQueryProvider'

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  return <ConsoleQueryProvider>{children}</ConsoleQueryProvider>
}
