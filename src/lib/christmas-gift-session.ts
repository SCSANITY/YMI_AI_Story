import { giftCheckoutMode } from '@/lib/christmas-gift-mode'
import type Stripe from 'stripe'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { getStripeServer } from '@/lib/stripe'
import { createOrderCheckoutFingerprint, requireMatchingCheckoutSession } from '@/lib/checkout-session-lock'
import { GiftCheckoutError, type selectedGiftQuote } from '@/lib/christmas-gift-quote-server'

type FrozenQuote = ReturnType<typeof selectedGiftQuote>

function requireGiftMode() {
  const mode = giftCheckoutMode()
  if (!mode) throw new GiftCheckoutError('Gift checkout is unavailable.', 503)
  return mode
}

function matchesGiftOrder(session: Stripe.Checkout.Session, orderId: string, mode: 'live' | 'test') {
  return session.livemode === (mode === 'live') && session.client_reference_id === orderId &&
    session.metadata?.order_id === orderId && session.metadata?.purchase_source === 'christmas-gift'
}

export async function cancelGiftOrder(orderId: string, sessionId: string | null) {
  const mode = requireGiftMode()
  if (sessionId) {
    const sessions = getStripeServer().checkout.sessions
    let session = await sessions.retrieve(sessionId)
    if (!matchesGiftOrder(session, orderId, mode)) {
      throw new GiftCheckoutError('Cannot confirm the payment session for this order.', 409)
    }
    if (session.status === 'open' && session.payment_status === 'unpaid') {
      try {
        session = await sessions.expire(sessionId)
      } catch {
        // A payment or another cancellation can win while Stripe processes this request.
        session = await sessions.retrieve(sessionId)
      }
    }
    if (session.status !== 'expired' || session.payment_status !== 'unpaid') {
      throw new GiftCheckoutError('Payment is in progress or complete. Refresh your orders.', 409)
    }
  }
  let update = supabaseAdmin.from('orders').update({ order_status: 'cancelled' })
    .eq('order_id', orderId).eq('order_status', 'unpaid').is('payment_id', null)
  update = sessionId ? update.eq('checkout_session_id', sessionId) : update.is('checkout_session_id', null)
  const updated = await update.select('order_id').maybeSingle()
  if (updated.error) throw new Error('Gift cancellation could not be confirmed')
  if (updated.data) return
  const latest = await supabaseAdmin.from('orders').select('order_status,payment_id').eq('order_id',orderId).single()
  if (latest.error) throw new Error('Gift cancellation could not be confirmed')
  if (latest.data?.order_status !== 'cancelled' || latest.data.payment_id)
    throw new GiftCheckoutError('The order changed. Refresh your orders and try again.', 409)
}
export async function startGiftSession(orderId: string, guest: boolean, baseUrl: string) {
  const mode = requireGiftMode()
  const { data: order, error } = await supabaseAdmin
    .from('orders')
    .select('order_status,checkout_session_id,email,book_song_purchases(quote)')
    .eq('order_id', orderId)
    .single()
  if (error || !order) throw new Error('Failed to read gift order')
  if (order.order_status !== 'unpaid') throw new GiftCheckoutError('order_already_processed', 409)
  const relation = order.book_song_purchases
  const receipt = Array.isArray(relation) ? (relation.length === 1 ? relation[0] : null) : relation
  if (!receipt?.quote) throw new Error('Missing purchase receipt')
  const q = receipt.quote as FrozenQuote
  const fingerprint = await createOrderCheckoutFingerprint(orderId)
  const stripe = getStripeServer()
  const previous = order.checkout_session_id
  if (previous) {
    const session = await stripe.checkout.sessions.retrieve(previous)
    if (!matchesGiftOrder(session, orderId, mode)) throw new GiftCheckoutError('Gift payment session mismatch.', 409)
    if (
      session.status === 'open' &&
      session.url &&
      session.amount_total === q.total &&
      session.currency === q.currency.toLowerCase() &&
      session.metadata?.checkout_fingerprint === fingerprint
    )
      return { orderId, url: session.url, sessionId: session.id }
    if (session.status !== 'expired') throw new GiftCheckoutError('order_already_processed', 409)
  }
  const currency = q.currency.toLowerCase()
  const discounted = 'voucher' in q && q.voucher === 'gift-order-usd-one'
  if (discounted && (q.currency !== 'USD' || q.total !== 100)) throw new Error('Invalid gift discount snapshot')
  const title = q.shippingMode === 'digital' ? 'Christmas PDF and song' : 'Christmas softcover book and song'
  const items: Stripe.Checkout.SessionCreateParams.LineItem[] = [
    {
      quantity: discounted ? 1 : q.quantity,
      price_data: {
        currency,
        unit_amount: discounted ? q.total : q.unit,
        product_data: {
          name: discounted ? title + ' × ' + q.quantity + ' (discount applied)' : title,
        },
      },
    },
  ]
  if (!discounted && q.shippingDueNow)
    items.push({
      quantity: 1,
      price_data: { currency, unit_amount: q.shippingDueNow, product_data: { name: 'Shipping' } },
    })
  const metadata = {
    order_id: orderId,
    is_guest: String(guest),
    checkout_fingerprint: fingerprint,
    purchase_source: 'christmas-gift',
  }
  const session = await stripe.checkout.sessions.create(
    {
      mode: 'payment',
      adaptive_pricing: { enabled: false },
      customer_email: order.email,
      client_reference_id: orderId,
      line_items: items,
      metadata,
      payment_intent_data: { metadata },
      success_url: baseUrl + '/checkout/success?orderId=' + orderId + '&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: baseUrl + '/christmas-gift?resume=' + encodeURIComponent(orderId),
    },
    { idempotencyKey: ['book-song', orderId, fingerprint, previous || 'first'].join(':') },
  )
  if (
    !matchesGiftOrder(session, orderId, mode) ||
    session.status !== 'open' ||
    session.amount_total !== q.total ||
    session.currency !== currency ||
    !session.url
  )
    throw new Error('Gift payment session does not match frozen quote')
  let lock = supabaseAdmin
    .from('orders')
    .update({ checkout_session_id: session.id, checkout_session_locked_at: new Date().toISOString() })
    .eq('order_id', orderId)
    .eq('order_status', 'unpaid')
  lock = previous ? lock.eq('checkout_session_id', previous) : lock.is('checkout_session_id', null)
  const result = await lock.select('order_id').maybeSingle()
  if (result.error) throw new Error('Gift session lock could not be confirmed')
  if (!result.data) {
    const check = await supabaseAdmin
      .from('orders')
      .select('checkout_session_id,order_status')
      .eq('order_id', orderId)
      .single()
    if (check.error) throw new Error('Gift session lock could not be confirmed')
    if (check.data?.order_status === 'cancelled' && check.data.checkout_session_id !== session.id)
      await stripe.checkout.sessions.expire(session.id)
    if (check.data?.checkout_session_id !== session.id || check.data.order_status !== 'unpaid')
      throw new GiftCheckoutError('order_already_processed', 409)
  }
  await requireMatchingCheckoutSession(orderId, session.id, fingerprint)
  return { orderId, url: session.url, sessionId: session.id }
}
