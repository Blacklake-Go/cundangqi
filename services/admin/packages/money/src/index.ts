import Decimal from 'decimal.js'

const Money = Decimal.clone({ precision: 40 })
const magnitude = /^(0|[1-9]\d{0,15})(\.\d{1,2})?$/

export function validAmount(value: string): boolean {
  return magnitude.test(value) && new Money(value).gt(0)
}

export function adjustedBalance(
  outstanding: string,
  approved: string,
  amount: string,
  direction: 'deduction' | 'addition',
) {
  if (
    !validAmount(amount) ||
    !magnitude.test(outstanding) ||
    !magnitude.test(approved.replace(/^-/, '')) ||
    !['deduction', 'addition'].includes(direction)
  )
    throw new RangeError('金额或方向无效')
  const delta = new Money(amount).times(direction === 'deduction' ? 1 : -1)
  const next = new Money(outstanding).minus(delta)
  const adjustment = new Money(approved).plus(delta)
  if (next.lt(0) || !magnitude.test(next.toFixed(2)) || !magnitude.test(adjustment.abs().toFixed(2)))
    throw new RangeError('调整金额超出可用范围')
  return { outstanding: next.toFixed(2), approved: adjustment.toFixed(2) }
}
