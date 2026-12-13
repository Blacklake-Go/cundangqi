import type { paths } from './generated'
import type { Command, Payload, Result, Admin } from '@cundangqi/contracts'
export { default as forms } from './forms.json'
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}
type Envelope<T> = { data: T; meta: { requestId: string; generatedAt: string; total?: number } }
export async function request<T>(path: string, body?: object, key?: string): Promise<Envelope<T>> {
  const res = await fetch('/api/v1/admin' + path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const value = await res.json().catch(() => null)
  if (!res.ok || !value?.meta?.requestId)
    throw new ApiError(
      res.status,
      value?.error?.code ?? 'UNAVAILABLE',
      value?.error?.message ?? '接口暂不可用',
    )
  return value
}
type AuthPath = Extract<keyof paths, `/auth/${string}`>
type AuthPost = Exclude<AuthPath, '/auth/me'>
export const auth = <T extends AuthPost>(
  path: T,
  body: paths[T]['post']['requestBody']['content']['application/json'],
) => request<paths[T]['post']['responses'][200]['content']['application/json']['data']>(path, body)
export const me = () => request<Admin>('/auth/me')
export const readPage = (url: string) => request<Result>(url)
export const send = <K extends Command>(name: K, input: Payload<K>, key: string) =>
  request<Record<string, unknown>>('/actions/' + name, input, key)
