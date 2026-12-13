export const listKeys = [
  'page',
  'pageSize',
  'tab',
  'sort',
  'dir',
  'status',
  'q',
  'channel',
  'profession',
  'category',
  'date',
  'differenceId',
  'requestKind',
  'period',
  'app',
  'env',
  'appTab',
] as const

export function listSearch(params: Pick<URLSearchParams, 'get'>) {
  const search = new URLSearchParams()
  for (const key of listKeys) {
    const value = params.get(key)
    if (value) search.set(key, value)
  }
  return search
}

export function listHref(path: string, search: URLSearchParams) {
  return path + (search.size ? '?' + search : '')
}
