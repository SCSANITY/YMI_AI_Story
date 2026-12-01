import { quoteGiftSelection } from '@/lib/gift-acceptance-voucher'
import { GiftCheckoutError } from '@/lib/christmas-gift-quote-server'

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: Request) {
  try {
    const input = await request.json().catch(() => null)
    const { quote } = await quoteGiftSelection(input)
    if (quote.shippingMode !== 'prepaid') return reply(quote)
    return reply({
      ...quote,
      methods: quote.methods.map(({ code, shippingDueNow, total }) => ({ code, shippingDueNow, total })),
    })
  } catch (error) {
    return error instanceof GiftCheckoutError
      ? reply({ error: error.message }, error.status)
      : reply({ error: 'quote_unavailable' }, 503)
  }
}
