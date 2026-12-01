import { DEFAULT_EXCHANGE_RATES } from '@/lib/i18n-config'
import { convertUsdToCurrency, fromMinorUnit, toMinorUnit, type CheckoutCurrency } from '@/lib/locale-pricing'

export const GIFT_LANGUAGES = { bookLanguage: 'en', songLanguage: 'en' } as const

// The checkout RPC saves this same minor-unit quote on the order and purchase receipt.
export function readGiftOrderAmounts(snapshot: unknown, currency: CheckoutCurrency, quantity: number) {
  if (!snapshot || typeof snapshot !== 'object') return null
  const quote = snapshot as Record<string, unknown>
  const {unit, total, shippingDueNow} = quote
  if (quote.bookLanguage !== 'en' || quote.songLanguage !== 'en' || quote.currency !== currency ||
      quote.quantity !== quantity || typeof unit !== 'number' || !Number.isSafeInteger(unit) || unit <= 0 ||
      typeof shippingDueNow !== 'number' || !Number.isSafeInteger(shippingDueNow) || shippingDueNow < 0 ||
      typeof total !== 'number' || !Number.isSafeInteger(total) || (quote.voucher === 'gift-order-usd-one' ? currency !== 'USD' || total !== 100 : total !== unit * quantity + shippingDueNow)) return null
  return { unit: fromMinorUnit(unit, currency), total: fromMinorUnit(total, currency) }
}

export function giftAmountMinor(hkd: number, currency: CheckoutCurrency) {
  return toMinorUnit(convertUsdToCurrency(hkd / DEFAULT_EXCHANGE_RATES.HKD, currency), currency)
}

export function giftCatalogPrices(currency: CheckoutCurrency) {
  return {
    unitsPerMajor: toMinorUnit(1, currency),
    PDF: giftAmountMinor(75, currency),
    Softcover: giftAmountMinor(199, currency),
  }
}
