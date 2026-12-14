import assert from 'node:assert/strict'
import test from 'node:test'
import { hongKongTime, money, paymentBreakdown, receiptTotals } from './team-notification'

const original = { currency: 'USD', minor: 6000 } as const
const receipt = {
  lines: [{ unitUsd: 30, quantity: 2 }],
  original,
  shipping: 0,
  snapshot: null,
  discounts: { product: 0, shipping: 0, multi: 0 },
}

test('no invented discounts on a full-price purchase and no mixed currency total', () => {
  const result = paymentBreakdown(receipt)
  assert.deepEqual(
    result.rows.map((r) => r.label),
    ['書本小計', '運費'],
  )
  assert.deepEqual(result.prices, ['USD 60.00'])
  const totals = receiptTotals(
    original,
    [
      { currency: 'HKD', minor: 20000 },
      { currency: 'USD', minor: 1200 },
    ],
    'HKT',
  )
  assert.deepEqual(
    totals.filter((r) => r.total).map((r) => r.value),
    ['HKD 200.00', 'USD 72.00'],
  )
  assert.equal(hongKongTime('2026-12-13T19:02:00Z'), '2026/12/14 03:02 HKT')
})

test('a changed exchange rate cannot create an invented discount or override the actual receipt', () => {
  const result = paymentBreakdown({
    ...receipt,
    original: { currency: 'HKD', minor: 58000 },
    discounts: { ...receipt.discounts, product: 10, productNote: '優惠碼 · PROMO10' },
  })
  assert.equal(result.prices.length, 0)
  assert.equal(result.rows[0].note, '優惠碼 · PROMO10')
  assert.ok(result.rows.every((r) => !r.value.includes('HKD')))
})

test('zero-decimal currencies, partial shipping discounts and a full shipping voucher reconcile', () => {
  const result = paymentBreakdown({
    ...receipt,
    shipping: 5,
    snapshot: { originalShippingAmountUsd: 8 },
    original: { currency: 'JPY', minor: 8940 },
    discounts: { ...receipt.discounts, shipping: 6, shippingNote: '優惠碼 · SHIP' },
  })
  assert.deepEqual(
    result.rows.map((r) => r.value),
    ['JPY 8,940', 'JPY 1,192', '− JPY 447', '− JPY 745'],
  )
  assert.equal(money({ currency: 'HKD', minor: 1250 }), 'HKD 12.50')
})

test('special gift checkout uses the paid gift quote, including the one-dollar voucher', () => {
  const gift = paymentBreakdown({
    ...receipt,
    original: { currency: 'USD', minor: 100 },
    snapshot: {
      currency: 'USD',
      bookLanguage: 'en',
      unit: 2000,
      quantity: 2,
      shippingDueNow: 0,
      total: 100,
      voucher: 'gift-order-usd-one',
    },
  })
  assert.deepEqual(
    gift.rows.map((r) => r.value),
    ['USD 40.00', '− USD 39.00', 'USD 0.00'],
  )
})
