import pages from './pages.json'

type Prototype = (typeof pages)[keyof typeof pages]

export function prototype(id: string): Prototype | undefined {
  if (id === 'ADMIN-DASH-001')
    return { ...pages[id], tableTitle: '待处理事项', columns: pages['ADMIN-DASH-002'].columns }
  if (Object.hasOwn(pages, id)) return pages[id as keyof typeof pages]
}
