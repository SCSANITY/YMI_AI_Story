import { receiptTotals, type Money, type TeamMessage } from './team-notification'

// Synthetic data only. Email Center previews never link to a real order.
export function sampleTeamMessage(upgrade: boolean): TeamMessage {
  const original: Money = { minor: 58000, currency: 'HKD' }
  const extra: Money = { minor: 20000, currency: 'HKD' }
  const date = '2026/12/13 10:32 HKT'
  return {
    displayId: 'YMI-2026-1048',
    time: upgrade ? '2026/12/14 15:42 HKT' : date,
    amount: upgrade ? extra : original,
    orderUrl: '#sample-order',
    books: [
      {
        title: 'Space Mission',
        edition: upgrade ? 'Signature Voice' : 'Hardcover',
        quantity: 1,
        price: 'HKD 299',
        upgraded: upgrade,
      },
      { title: 'Secret Journey Through Eight Plants', edition: 'Hardcover', quantity: 1, price: 'HKD 299' },
    ],
    production: upgrade
      ? [
          { label: 'Voice PDF', value: 'Preparing Voice PDF' },
          { label: '錄音', value: 'Awaiting Customer' },
          { label: '送印', value: 'Not Released' },
        ]
      : undefined,
    payment: [
      { label: '書本小計', value: 'HKD 598.00' },
      { label: '商品折扣', note: '優惠碼 · STORY30', value: '− HKD 30.00' },
      { label: '多本優惠', note: '自動套用', value: '− HKD 20.00' },
      { label: '運費', value: 'HKD 42.00' },
      { label: '運費折扣', note: '優惠券 · 配送禮券', value: '− HKD 10.00' },
      ...receiptTotals(original, upgrade ? [extra] : [], date),
    ],
    contact: [
      { label: '顧客姓名', value: '陳曉晴' },
      { label: '電郵', value: 'sunnie.chan@example.com' },
      { label: '收貨地區', value: '香港 · 九龍' },
      { label: '配送方式', value: '標準配送' },
    ],
  }
}
