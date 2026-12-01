import { DEFAULT_EXCHANGE_RATES } from '@/lib/i18n-config'
import { convertUsdToCurrency, toMinorUnit, type CheckoutCurrency } from '@/lib/locale-pricing'

export const GIFT_LANGUAGES = { bookLanguage: 'en', songLanguage: 'en' } as const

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
