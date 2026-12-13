const amounts: Record<string, readonly string[]> = {
  'FIN-002': ['金额'],
  'FIN-003': ['到账金额'],
  'FIN-004': ['档期报价', '应收金额', '已收金额', '待收金额', '已确认差额调整'],
  'FIN-005': ['应收金额', '已收金额', '待收金额', '已批准调整', '申报金额', '差异金额'],
}
const terms: Record<string, Record<string, string>> = {
  'FIN-002:类型': { income: '收入', expense: '支出', adjustment: '调整' },
  'FIN-003:款项阶段': { deposit: '定金', installment: '分期款', final: '尾款', other: '其他' },
  'FIN-004:状态': {
    unpaid: '待收款',
    partial: '部分结算',
    paid: '已结清',
    overdue: '逾期',
    cancelled: '已取消',
  },
  'FIN-005:状态': { confirmed: '已确认', discrepancy: '待核对' },
  'FIN-005:差异原因': { tax: '税费', commission: '佣金', overtime: '加班', instalment: '分期款' },
}

export function financialCell(page: string, field: string, row: Record<string, unknown>) {
  if (page === 'FIN-005' && row.来源 !== 'V3 原生差异') return
  const value = row[field]
  if (typeof value !== 'string') return
  const label = terms[page + ':' + field]
  if (label && Object.hasOwn(label, value)) return label[value]
  if (!amounts[page]?.includes(field)) return
  const currency = row.币种
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return
  const amount = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value)
  if (!amount) return
  let direction = amount[1]
  if (!direction && page === 'FIN-002') {
    if (row.类型 === 'income') direction = '+'
    if (row.类型 === 'expense') direction = '-'
  }
  const units = amount[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return (
    direction + (currency === 'CNY' ? '¥' : currency + ' ') + units + '.' + (amount[3] ?? '').padEnd(2, '0')
  )
}
