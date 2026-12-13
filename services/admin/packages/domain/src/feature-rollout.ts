import { createHash } from 'node:crypto'
import { CoreError } from './core/policy'

export function enabledFor(flag: string, userId: string, percentage: number, whitelist: readonly string[]) {
  if (!Number.isInteger(percentage) || percentage < 0 || percentage > 100)
    throw new CoreError(400, '无效灰度比例')
  return (
    whitelist.includes(userId) ||
    (createHash('sha256')
      .update(flag + ':' + userId)
      .digest()
      .readUInt32BE(0) /
      2 ** 32) *
      100 <
      percentage
  )
}
