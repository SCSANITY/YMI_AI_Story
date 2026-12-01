import assert from 'node:assert/strict'
import test from 'node:test'
import { shippingHarness } from './helpers/shipping-discount-harness.mjs'

const input = { story: 'Christmasboy_story', edition: 'Softcover', quantity: 3, currency: 'HKD',
  destination: { country: 'HK', zip: '000000', city: 'Hong Kong' } }
function post(harness, body) {
  const route = harness.load('app/api/christmas-gift/quote/route.ts')
  return route.POST(new Request('https://example.test/api/christmas-gift/quote', { method: 'POST', body: JSON.stringify(body) }))
}

test('Hong Kong and mainland China collect freight on delivery at every quantity', async () => {
  const h = shippingHarness({ percent: 60 })
  for (const country of ['HK', 'CN']) {
    for (const quantity of [1, 3, 99]) {
      const response = await post(h, { ...input, quantity, destination: { ...input.destination, country } })
      assert.equal(response.status, 200)
      const quote = await response.json()
      assert.equal(quote.shippingMode, 'collect')
      assert.equal(quote.destinationCountry, country)
      assert.equal(quote.shippingDueNow, 0)
      assert.equal(quote.total, 19900 * quantity)
    }
  }
  assert.deepEqual(h.calls, [])
  assert.deepEqual(h.stripeCalls, [])
})

test('overseas gift cannot fall back to a storefront rate or a client-supplied freight price', async () => {
  const h = shippingHarness({ percent: 60 })
  for (const country of ['US', 'JP']) {
    const body = { ...input, destination: { ...input.destination, country } }
    assert.equal((await post(h, body)).status, 422)
    assert.equal((await post(h, { ...body, shippingDueNow: 0 })).status, 400)
  }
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
    assert.equal(quote.shippingMode, 'digital')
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
