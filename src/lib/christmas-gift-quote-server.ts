import { CURRENCY_GROUP_ORDER } from '@/lib/currency-regions'
import { giftLanguage } from '@/lib/christmas-gift-languages'
import { giftAmountMinor, giftCatalogPrices } from '@/lib/christmas-gift-pricing'
import { calculateShippingQuote } from '@/lib/shipping-quote-server'
import { parseCartItemQuantity } from '@/lib/cart-quantity'
import { DEFAULT_EXCHANGE_RATES } from '@/lib/i18n-config'
import type { CheckoutCurrency } from '@/lib/locale-pricing'

export class GiftCheckoutError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
export type GiftSelection = {
  bookLanguage?: string
  story: string
  edition: string
  quantity: number
  currency: CheckoutCurrency
  destination?: { country: string; city: string; zip: string; region?: string; addressLine1?: string }
}
export async function calculateGiftQuote(body: GiftSelection) {
  if (
    !body ||
    !['Christmasboy_story', 'Christmasgirl_story'].includes(body.story) ||
    !['Softcover', 'PDF'].includes(body.edition) ||
    (body.bookLanguage !== undefined && !giftLanguage(body.bookLanguage)) ||
    !Number.isInteger(body.quantity) ||
    !CURRENCY_GROUP_ORDER.includes(body.currency) ||
    Object.keys(body).some((key) => !['story', 'edition', 'quantity', 'currency', 'destination', 'bookLanguage'].includes(key))
  ) {
    throw new GiftCheckoutError('invalid_selection', 400)
  }
  let quantity: number
  try {
    quantity = parseCartItemQuantity(body.quantity)
  } catch {
    throw new GiftCheckoutError('invalid_quantity', 400)
  }
  const unit = giftCatalogPrices(body.currency)[body.edition as 'PDF' | 'Softcover']
  const subtotal = unit * quantity
  const line = { bookLanguage: body.bookLanguage ?? 'en', currency: body.currency, unit, quantity, subtotal }
  if (body.edition === 'PDF') return { ...line, shippingMode: 'digital' as const, total: subtotal }
  const d = body.destination
  if (
    !d ||
    typeof d.country !== 'string' ||
    !/^[A-Z]{2}$/.test(d.country) ||
    ![d.city, d.zip].every((v) => typeof v === 'string' && v.trim() && v.length <= 200) ||
    ![d.region, d.addressLine1].every((v) => v == null || (typeof v === 'string' && v.length <= 500))
  )
    throw new GiftCheckoutError('missing_address', 400)
  if (d.country === 'HK' || d.country === 'CN')
    return {
      ...line,
      shippingMode: 'collect' as const,
      destinationCountry: d.country,
      shippingDueNow: 0,
      total: subtotal,
    }
  if (d.country === 'MO' || d.country === 'TW') throw new GiftCheckoutError('unavailable_destination', 422)
  const shipping = await calculateShippingQuote({ country: d.country, city: d.city, zip: d.zip })
  const methods = shipping.options
    .filter((o) => ['standard', 'speedy'].includes(o.methodCode))
    .map((o) => {
      const hkd = o.snapshot.originalCostHkd
      if (typeof hkd !== 'number' || !Number.isFinite(hkd) || hkd < 0) throw new Error('Invalid tariff')
      const shippingDueNow = giftAmountMinor(hkd, body.currency)
      return {
        code: o.methodCode,
        shippingDueNow,
        total: subtotal + shippingDueNow,
        originalCostHkd: hkd,
        zoneCode: o.snapshot.zoneCode,
      }
    })
  if (!shipping.available || !methods.length) throw new GiftCheckoutError('unavailable_destination', 422)
  const preferred = methods.find((m) => m.code === shipping.selectedMethod) ?? methods[0]
  return {
    ...line,
    shippingMode: 'prepaid' as const,
    destinationCountry: d.country,
    methods,
    defaultMethod: preferred.code,
  }
}
export function selectedGiftQuote(q: Awaited<ReturnType<typeof calculateGiftQuote>>, method: unknown) {
  if (q.shippingMode !== 'prepaid') {
    if (method != null) throw new GiftCheckoutError('quote_changed', 409)
    return { ...q, shippingDueNow: 0, shippingUsd: 0 }
  }
  const chosen = q.methods.find((m) => m.code === method)
  if (!chosen) throw new GiftCheckoutError('quote_changed', 409)
  const { methods, defaultMethod, ...line } = q
  return {
    ...line,
    method: chosen.code,
    shippingDueNow: chosen.shippingDueNow,
    total: chosen.total,
    zoneCode: chosen.zoneCode,
    originalCostHkd: chosen.originalCostHkd,
    shippingUsd: chosen.originalCostHkd / DEFAULT_EXCHANGE_RATES.HKD,
  }
}
