import { CURRENCY_GROUP_ORDER } from '@/lib/currency-regions'
import { GIFT_LANGUAGES, giftAmountMinor, giftCatalogPrices } from '@/lib/christmas-gift-pricing'
import { calculateShippingQuote } from '@/lib/shipping-quote-server'
import { parseCartItemQuantity } from '@/lib/cart-quantity'

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null)
  if (!body || !['Christmasboy_story', 'Christmasgirl_story'].includes(body.story)
    || !['Softcover', 'PDF'].includes(body.edition) || !Number.isInteger(body.quantity)
    || !CURRENCY_GROUP_ORDER.includes(body.currency)
    || Object.keys(body).some(key => !['story', 'edition', 'quantity', 'currency', 'destination'].includes(key))) {
    return reply({ error: 'invalid_selection' }, 400)
  }
  let quantity: number
  try { quantity = parseCartItemQuantity(body.quantity) }
  catch { return reply({ error: 'invalid_quantity' }, 400) }
  const edition = body.edition as 'PDF' | 'Softcover'
  const prices = giftCatalogPrices(body.currency)
  const unit = prices[edition]
  const subtotal = unit * quantity
  const line = { ...GIFT_LANGUAGES, currency: body.currency, unit, quantity, subtotal }
  if (edition === 'PDF') return reply({ ...line, shippingMode: 'digital', total: subtotal })

  const dest = body.destination
  if (!dest || typeof dest.country !== 'string' || !/^[A-Z]{2}$/.test(dest.country)
    || ![dest.city, dest.zip].every(value => typeof value === 'string' && value.trim() && value.length <= 200)
    || ![dest.region, dest.addressLine1].every(value => value == null || typeof value === 'string' && value.length <= 500)) {
    return reply({ error: 'missing_address' }, 400)
  }
  if (dest.country === 'HK' || dest.country === 'CN') {
    return reply({ ...line, shippingMode: 'collect', destinationCountry: dest.country,
      shippingDueNow: 0, total: subtotal })
  }
  // These destinations have no agreed gift shipping mode yet.
  if (dest.country === 'MO' || dest.country === 'TW') return reply({ error: 'unavailable_destination' }, 422)
  try {
    const { country, city, zip } = dest
    const quote = await calculateShippingQuote({ country, city, zip })
    const methods = quote.options.filter(option => ['standard','speedy'].includes(option.methodCode)).map(option => {
      const fullRate = option.snapshot.originalCostHkd
      if (typeof fullRate !== 'number' || !Number.isFinite(fullRate) || fullRate < 0) throw new Error('Invalid tariff')
      const shippingDueNow = giftAmountMinor(fullRate, body.currency)
      return { code: option.methodCode, shippingDueNow, total: subtotal + shippingDueNow }
    })
    if (!quote.available || !methods.length) return reply({ error: 'unavailable_destination' }, 422)
    const defaultMethod = methods.find(method => method.code === quote.selectedMethod) ?? methods[0]
    return reply({ ...line, shippingMode: 'prepaid', destinationCountry: country, methods, defaultMethod: defaultMethod.code })
  } catch {
    return reply({ error: 'quote_unavailable' }, 503)
  }
}
