import assert from 'node:assert/strict'
import test from 'node:test'
import { shippingHarness } from './helpers/shipping-discount-harness.mjs'

const input = { story: 'Christmasboy_story', edition: 'Softcover', quantity: 3, currency: 'HKD',
  destination: { country: 'HK', zip: '000000', city: 'Hong Kong' } }
function post(harness, body) {
  const route = harness.load('app/api/christmas-gift/quote/route.ts')
  return route.POST(new Request('https://example.test/api/christmas-gift/quote', { method: 'POST', body: JSON.stringify(body) }))
}

test('gift and storefront read the same tariffs, only the storefront discounts shipping', async () => {
  const h = shippingHarness({ percent: 60 })
  h.tables.shipping_base_rates.forEach((rate, i) => { rate.base_cost_hkd = 30 * (i + 1) })
  const quote = await (await post(h, input)).json()
  assert.deepEqual(quote.methods, [{ code: 'standard', shipping: 3000, total: 62700 }, { code: 'speedy', shipping: 6000, total: 65700 }])
  assert.equal((await h.quote()).options[0].snapshot.finalCostHkd, 12)
  h.tables.shipping_base_rates[0].base_cost_hkd = 38
  h.rules[0].handling_fee_hkd = 2
  assert.equal((await (await post(h, input)).json()).methods[0].shipping, 4000)
  h.tables.shipping_country_method_support.pop()
  assert.equal((await (await post(h, input)).json()).methods.length, 1)
  assert.equal((await post(h, { ...input, destination: { ...input.destination, country: 'JP' } })).status, 422)
  assert.deepEqual(h.calls, [])
  assert.deepEqual(h.stripeCalls, [])
})

test('digital totals use rounded catalog units for both stories and all currencies, without shipping', async () => {
  const h = shippingHarness()
  const catalog = await h.load('app/api/christmas-gift/catalog/route.ts').GET(new Request('https://example.test/')).json()
  for (const [currency, prices] of Object.entries(catalog.prices)) {
    const quote = await (await post(h, { ...input, currency, story: 'Christmasgirl_story', edition: 'PDF', destination: null })).json()
    assert.equal(quote.unit, prices.PDF)
    assert.equal(quote.bookLanguage, 'en')
    assert.equal(quote.songLanguage, 'en')
    assert.equal(quote.total, 3 * prices.PDF)
    assert.deepEqual(quote.methods, [])
  }
})

test('invalid selections and client price or coupon overrides cannot obtain a quote', async () => {
  const h = shippingHarness()
  for (const patch of [{ quantity: 100 }, { quantity: -1 }, { quantity: 0.5 }, { story: 'Other' },
    { edition: 'Hardcover' }, { currency: 'ZZZ' }, { discountCode: 'SERENDIPITY110' },
    { shippingAmountUsd: 0 }, { destination: {} }]) {
    assert.equal((await post(h, { ...input, ...patch })).status, 400)
  }
})
