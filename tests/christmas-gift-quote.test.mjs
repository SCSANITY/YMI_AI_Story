import assert from 'node:assert/strict'
import test from 'node:test'
import { shippingHarness } from './helpers/shipping-discount-harness.mjs'

const input = { story: 'Christmasboy_story', edition: 'Softcover', quantity: 3, currency: 'HKD',
  destination: { country: 'HK', zip: '000000', city: 'Hong Kong' } }

test('ordinary storefront checkout cannot reprice either gift format with storefront promotions', async () => {
  for (const [product_type, package_type] of [['physical','softcover'], ['ebook','digital']]) {
    const h = shippingHarness({ percent: 60, guest: true })
    Object.assign(h.tables.cart_items[0], {
      quantity: 2, product_type, package_type,
      creations: { template_id: 'Christmasgirl_story', preview_job_id: null, customize_snapshot: { source: 'christmas-gift' } },
    })
    for (const action of [h.paymentQuote, h.checkout]) {
      const response = await action('USD', 'standard')
      assert.equal(response.status, 409)
      assert.equal((await response.json()).code, 'edition_no_longer_available')
    }
    assert.deepEqual(h.stripeCalls, [])
  }
})
function post(harness, body) {
  const route = harness.load('app/api/christmas-gift/quote/route.ts')
  return route.POST(new Request('https://example.test/api/christmas-gift/quote', { method: 'POST', body: JSON.stringify(body) }))
}

test('paid and unpaid order displays use the same minor-unit gift amounts as Stripe', async () => {
  const h = shippingHarness()
  const { readGiftOrderAmounts } = h.load('src/lib/christmas-gift-pricing.ts')
  const { calculateGiftQuote, selectedGiftQuote } = h.load('src/lib/christmas-gift-quote-server.ts')
  for (const currency of ['HKD', 'JPY', 'USD']) {
    for (const edition of ['PDF', 'Softcover']) {
      const quote = selectedGiftQuote(await calculateGiftQuote({ ...input, currency, edition }), null)
      const scale = currency === 'JPY' ? 1 : 100
      const amounts = readGiftOrderAmounts(quote, currency, input.quantity)
      assert.equal(amounts.unit, quote.unit / scale)
      assert.equal(amounts.total, quote.total / scale)
      if (currency === 'HKD') assert.equal(amounts.unit, edition === 'PDF' ? 75 : 199)
      assert.equal(readGiftOrderAmounts(quote, currency, 1), null)
    }
  }
  assert.equal(readGiftOrderAmounts({ originalCostHkd: 30 }, 'HKD', 1), null)
})

test('ordinary checkout environments leave the gift payment endpoint closed', async () => {
  const h = shippingHarness()
  const response = await h.load('app/api/christmas-gift/checkout/route.ts').POST(
    new Request('https://example.test/api/christmas-gift/checkout', { method: 'POST' }),
  )
  assert.equal(response.status, 404)
  assert.deepEqual(h.rpcCalls, [])
  assert.deepEqual(h.stripeCalls, [])
})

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

test('overseas prepaid uses enabled storefront tariffs before discounts, once per order', async () => {
  const h = shippingHarness({ percent: 60 })
  h.tables.shipping_zone_countries.push({ enabled: true, zone_code: 'JP1', country_code: 'JP', region_key: null, priority: 1 })
  for (const [i, code] of ['standard', 'speedy'].entries()) {
    h.tables.shipping_country_method_support.push({ enabled: true, country_code: 'JP', method_code: code })
    h.tables.shipping_base_rates.push({ enabled: true, zone_code: 'JP1', method_code: code, weight_kg: 1, base_cost_hkd: 78 * (i + 1) })
  }
  const body = { ...input, currency: 'USD', destination: { country: 'JP', city: 'Tokyo', zip: '1000001' } }
  const quote = await (await post(h, body)).json()
  assert.equal(quote.shippingMode, 'prepaid')
  assert.equal(quote.defaultMethod, 'standard')
  assert.equal(quote.destinationCountry, 'JP')
  assert.deepEqual(quote.methods, [
    { code: 'standard', shippingDueNow: 1000, total: quote.subtotal + 1000 },
    { code: 'speedy', shippingDueNow: 2000, total: quote.subtotal + 2000 },
  ])
  h.tables.shipping_country_method_support.find(row => row.country_code === 'JP' && row.method_code === 'standard').enabled = false
  h.rules[1].handling_fee_hkd = 39
  const revised = await (await post(h, { ...body, currency: 'HKD', quantity: 1 })).json()
  assert.equal(revised.defaultMethod, 'speedy')
  assert.deepEqual(revised.methods, [{ code: 'speedy', shippingDueNow: 19500, total: 39400 }])
})

test('missing overseas tariff or client-supplied freight cannot obtain a payable quote', async () => {
  const h = shippingHarness({ percent: 60 })
  for (const country of ['US', 'JP', 'MO', 'TW']) {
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
    assert.equal(quote.songLanguage, undefined)
    assert.equal(quote.total, 3 * prices.PDF)
    assert.equal(quote.shippingMode, 'digital')
  }
})

test('invalid selections and client price or coupon overrides cannot obtain a quote', async () => {
  const h = shippingHarness()
  for (const patch of [{ quantity: 100 }, { quantity: -1 }, { quantity: 0.5 }, { story: 'Other' },
    { edition: 'Hardcover' }, { currency: 'ZZZ' }, { discountCode: 'SERENDIPITY110' },
    { shippingAmountUsd: 0 }, { destination: {} }]) {
    assert.equal((await post(h, { ...input, ...patch })).status, 'discountCode' in patch ? 409 : 400)
  }
})

test('gift book language survives quoting without assigning a song language or changing the price', async () => {
  const h = shippingHarness()
  for (const code of ['en','zh-Hant','zh-Hans','es','fr','de']) {
    const result = await post(h, {...input, bookLanguage:code})
    assert.equal(result.status, 200)
    const quote = await result.json()
    assert.deepEqual([quote.bookLanguage,quote.songLanguage,quote.total],[code,undefined,59700])
  }
  for (const invalid of [null, 'it', 'constructor']) {
    assert.equal((await post(h, {...input, bookLanguage:invalid})).status,400)
  }
})
