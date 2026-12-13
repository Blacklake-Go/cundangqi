import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto'
import { ServiceUnavailableException } from '@nestjs/common'
import { z } from 'zod'
import { newPasswordSchema } from '@cundangqi/contracts'

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const base32 = z.string().regex(/^[A-Z2-7]{32}$/)

export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export const token = () => randomBytes(32).toString('base64url')

function key() {
  const hex = process.env.ADMIN_MFA_KEY
  if (!hex || !/^[0-9a-f]{64}$/i.test(hex)) throw new ServiceUnavailableException('管理员密钥未配置')
  return Buffer.from(hex, 'hex')
}

export function resetHash(adminId: string, code: string) {
  return createHmac('sha256', key())
    .update('reset:' + adminId + ':' + code)
    .digest('hex')
}

async function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 * 1024 }, (error, result) =>
      error ? reject(error) : resolve(result),
    )
  })
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex')
  const hash = await derive(newPasswordSchema.parse(password), salt)
  return salt + ':' + hash.toString('hex')
}

export async function verifyPassword(password: string, stored?: string) {
  const [salt, hash] = stored?.split(':') ?? ['0'.repeat(32), '0'.repeat(128)]
  const actual = await derive(password, salt)
  return timingSafeEqual(actual, Buffer.from(hash, 'hex')) && !!stored
}

export function encryptSecret(adminId: string, secret: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  cipher.setAAD(Buffer.from(adminId))
  const data = Buffer.concat([cipher.update(base32.parse(secret)), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
}

function decryptSecret(adminId: string, encrypted: string) {
  const data = Buffer.from(encrypted, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12))
  decipher.setAAD(Buffer.from(adminId))
  decipher.setAuthTag(data.subarray(12, 28))
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString()
}

export function totp(secret: string, timeMs = Date.now()): string {
  const bits = [...base32.parse(secret)].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('')
  const bytes = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(timeMs / 30000)))
  const mac = createHmac('sha1', bytes).update(counter).digest()
  const value = mac.readUInt32BE(mac[19] & 15) & 0x7fffffff
  return String(value % 1000000).padStart(6, '0')
}

export function matchStep(adminId: string, encrypted: string, code: string) {
  const secret = decryptSecret(adminId, encrypted)
  const current = Math.floor(Date.now() / 30000)
  return [current, current - 1, current + 1].find((step) =>
    timingSafeEqual(Buffer.from(totp(secret, step * 30000)), Buffer.from(code)),
  )
}
