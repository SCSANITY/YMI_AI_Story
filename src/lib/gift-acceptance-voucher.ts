import { resolveCheckoutOwner } from '@/lib/checkout-owner'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { GiftCheckoutError, type calculateGiftQuote } from '@/lib/christmas-gift-quote-server'

// The grant is issued to a customer ID associated with a verified Auth account.
// An email typed on the gift form never identifies the voucher holder.
export async function acceptanceOffer(request: Request) {
  const owner = await resolveCheckoutOwner(request, { optional: true, allowAnon: false, verification: 'claims' })
  if (owner?.ownerType !== 'customer') return false
  const { data, error } = await supabaseAdmin.from('book_song_acceptance_vouchers')
    .select('order_id,orders(order_status,payment_id)').eq('customer_id', owner.customerId).maybeSingle()
  if (error) throw new Error('Voucher lookup failed')
  if (!data) return false
  const order = Array.isArray(data.orders) ? data.orders[0] : data.orders
  return data.order_id == null || (order?.order_status === 'cancelled' && !order.payment_id)
}

export function acceptanceQuote(quote: Awaited<ReturnType<typeof calculateGiftQuote>>) {
  if (quote.shippingMode !== 'digital' || quote.currency !== 'HKD' || quote.quantity !== 1 || quote.unit !== 7500)
    throw new GiftCheckoutError('voucher_unavailable', 409)
  return { ...quote, voucher: 'team-pdf-acceptance', listUnit: quote.unit, unit: 500, subtotal: 500, total: 500 }
}
