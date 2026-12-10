import { convertUsdToCurrency, fromMinorUnit, normalizeCheckoutCurrency, toMinorUnit } from '@/lib/locale-pricing'

export async function deliveryOffer(
  order: { created_at: string; checkout_currency: string },
  quantity: number, title: string,
) {
  const launch = Date.parse(process.env.BOOK_UPGRADE_LAUNCH_AT ?? '')
  if (!Number.isFinite(launch) || launch > Date.now()) return undefined
  if (!(Date.parse(order.created_at) >= launch)) return null
  const { supabaseAdmin } = await import('@/lib/supabaseAdmin')
  const { data, error } = await supabaseAdmin.from('upgrade_prices').select('unit_hkd_minor')
    .eq('source_package', 'basic').eq('target_package', 'supreme').single()
  if (error || !data || !title.trim()) throw new Error('Cannot load upgrade offer')
  return upgradeOffer(title, quantity, data.unit_hkd_minor, order.checkout_currency)
}

export type UpgradeOffer = { title: string; quantity: number; amount: string }

export function upgradeTotal(unitHkdMinor: number, quantity: number, code: string) {
  const currency = normalizeCheckoutCurrency(code)
  const totalHkd = unitHkdMinor * quantity
  if (currency !== code || !Number.isSafeInteger(quantity) || quantity < 1 ||
      !Number.isSafeInteger(unitHkdMinor) || !Number.isSafeInteger(totalHkd) || totalHkd <= 0) {
    throw new Error('Invalid upgrade price')
  }
  const usd = fromMinorUnit(totalHkd, 'HKD') / convertUsdToCurrency(1, 'HKD')
  return toMinorUnit(convertUsdToCurrency(usd, currency), currency)
}

export function upgradeOffer(title: string, quantity: number, unitHkdMinor: number, currency: string): UpgradeOffer {
  const total = upgradeTotal(unitHkdMinor, quantity, currency)
  const amount = new Intl.NumberFormat('en-US', {
    style: 'currency', currency, currencyDisplay: currency === 'HKD' ? 'symbol' : 'code',
    minimumFractionDigits: 0,
  }).format(fromMinorUnit(total, normalizeCheckoutCurrency(currency)))
  return { title, quantity, amount }
}
