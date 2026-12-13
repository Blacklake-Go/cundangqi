import { expect, it } from 'vitest'
import { financialCell } from '../apps/admin/src/financial-cell'

it('renders the confirmed finance labels and exact decimal amounts without changing ledger values', () => {
  const row = { 金额: '9007199254740993.01', 币种: 'CNY', 类型: 'expense' }
  expect(financialCell('FIN-002', '金额', row)).toBe('-¥9,007,199,254,740,993.01')
  expect(financialCell('FIN-002', '类型', row)).toBe('支出')
  expect(row.金额).toBe('9007199254740993.01')
  expect(financialCell('FIN-003', '到账金额', { 到账金额: '0.5', 币种: 'USD' })).toBe('USD 0.50')
  expect(financialCell('FIN-004', '状态', { 状态: 'partial' })).toBe('部分结算')
  expect(financialCell('FIN-004', '档期报价', { 档期报价: null, 币种: 'CNY' })).toBeUndefined()
})
