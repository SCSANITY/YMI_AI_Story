import { CURRENCY_GROUP_ORDER, getCurrencyRegionOption } from '@/lib/currency-regions'
import { CURRENCY_GEO_COOKIE, readCookieValue } from '@/lib/currency-geo'
import { DEFAULT_EXCHANGE_RATES } from '@/lib/i18n-config'
import { convertUsdToCurrency, toMinorUnit } from '@/lib/locale-pricing'

// Display prices only. Payment must quote the owned order again on the server.
export function GET(request: Request) {
  const region = readCookieValue(request.headers.get('cookie') ?? '', CURRENCY_GEO_COOKIE)
    ?? request.headers.get('x-vercel-ip-country')
  const prices = Object.fromEntries(CURRENCY_GROUP_ORDER.map(currency => {
    const minor = (hkd: number) => toMinorUnit(convertUsdToCurrency(hkd / DEFAULT_EXCHANGE_RATES.HKD, currency), currency)
    return [currency, {
      unitsPerMajor: toMinorUnit(1, currency),
      PDF: minor(75),
      Softcover: minor(199),
      hongKongShipping: { Standard: minor(30), Speedy: minor(60) },
    }]
  }))
  return Response.json({ defaultCurrency: getCurrencyRegionOption(region)?.currency ?? 'USD', prices }, {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
