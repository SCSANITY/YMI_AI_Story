import { CURRENCY_GROUP_ORDER, getCurrencyRegionOption } from '@/lib/currency-regions'
import { CURRENCY_GEO_COOKIE, readCookieValue } from '@/lib/currency-geo'
import { giftCatalogPrices } from '@/lib/christmas-gift-pricing'
import { giftTestCheckoutEnabled } from '@/lib/christmas-gift-sandbox'

// Display prices only. Payment must quote the owned order again on the server.
export function GET(request: Request) {
  const region = readCookieValue(request.headers.get('cookie') ?? '', CURRENCY_GEO_COOKIE)
    ?? request.headers.get('x-vercel-ip-country')
  const prices = Object.fromEntries(CURRENCY_GROUP_ORDER.map(currency => [currency, giftCatalogPrices(currency)]))
  return Response.json({ defaultCurrency: getCurrencyRegionOption(region)?.currency ?? 'USD', prices, testCheckout: giftTestCheckoutEnabled() }, {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
