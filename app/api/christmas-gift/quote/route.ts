import { calculateGiftQuote, GiftCheckoutError } from '@/lib/christmas-gift-quote-server'

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: Request) {
  try {
    const quote = await calculateGiftQuote(await request.json().catch(() => null))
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
