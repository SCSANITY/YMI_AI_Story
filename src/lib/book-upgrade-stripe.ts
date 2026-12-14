import 'server-only'
import type Stripe from 'stripe'
import { dispatchUpgradeNotice } from '@/lib/book-upgrade-notice'
import { scheduleTeamNotification } from '@/lib/team-notification-schedule'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { isUuid } from '@/lib/validators'

// Checkout must supply book_upgrade_id on both the Session and payment_intent_data.
// Use one signed success event as the clock, even if Checkout notifications arrive first.
export async function handleUpgradeEvent(stripe: Stripe, event: Stripe.Event): Promise<boolean> {
  if (event.type !== 'payment_intent.succeeded' && event.type !== 'checkout.session.completed' &&
      event.type !== 'checkout.session.async_payment_succeeded' && event.type !== 'checkout.session.expired' &&
      event.type !== 'checkout.session.async_payment_failed') return false
  const upgradeId = event.data.object.metadata?.book_upgrade_id
  if (upgradeId === undefined) return false
  if (!isUuid(upgradeId)) throw new Error('Invalid upgrade reference')
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    return true
  }

  const { data: quote, error } = await supabaseAdmin.from('book_upgrades')
    .select('checkout_session_id,amount_minor,currency,paid_at,expired_at')
    .eq('upgrade_id', upgradeId).maybeSingle()
  if (error || !quote) throw new Error('Missing upgrade quote')
  // A create interrupted before binding can still emit a signed expiry event.
  // Never infer a successful payment binding from that event.
  const sessionId = quote.checkout_session_id ?? (event.type === 'checkout.session.expired' ? event.data.object.id : null)
  if (!sessionId) throw new Error('Missing bound upgrade session')
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] })
  if (session.id !== sessionId || session.metadata?.book_upgrade_id !== upgradeId ||
      session.livemode !== event.livemode || session.mode !== 'payment' ||
      session.amount_total !== quote.amount_minor || session.currency?.toUpperCase() !== quote.currency) {
    throw new Error('Mismatched upgrade session')
  }
  const intent = session.payment_intent
  if (event.type !== 'payment_intent.succeeded') {
    if (event.data.object.id !== session.id) throw new Error('Mismatched upgrade closure')
    if (quote.paid_at || quote.expired_at || session.payment_status === 'paid') return true
    const expired = session.status === 'expired' && (!intent || (typeof intent !== 'string' && intent.status === 'canceled'))
    const failed = event.type === 'checkout.session.async_payment_failed' && session.status === 'complete' &&
      intent && typeof intent !== 'string' && intent.status === 'canceled'
    if (session.payment_status !== 'unpaid' || !(expired || failed)) throw new Error('Upgrade payment is unresolved')
    const closed = quote.checkout_session_id
      ? await supabaseAdmin.rpc('close_unpaid_book_upgrade', { p_upgrade: upgradeId, p_session: session.id })
      : await supabaseAdmin.rpc('close_unbound_book_upgrade', { p_upgrade: upgradeId })
    if (closed.error || closed.data !== true) throw new Error('Could not close unpaid upgrade')
    return true
  }

  const payment = event.data.object
  if (!intent || typeof intent === 'string' || intent.id !== payment.id || intent.status !== 'succeeded' ||
      session.status !== 'complete' || session.payment_status !== 'paid' || payment.status !== 'succeeded' ||
      payment.amount_received !== quote.amount_minor || payment.currency.toUpperCase() !== quote.currency ||
      intent.amount_received !== payment.amount_received || intent.currency !== payment.currency || quote.expired_at) {
    throw new Error('Unverified upgrade payment')
  }
  const result = await supabaseAdmin.rpc('settle_book_upgrade', {
    p_upgrade: upgradeId, p_session: session.id, p_payment: payment.id,
    p_amount: payment.amount_received, p_currency: quote.currency,
    p_session_created: new Date(session.created * 1000).toISOString(),
    p_paid: new Date(event.created * 1000).toISOString(),
  })
  if (result.error || !result.data) throw new Error('Upgrade settlement failed')
  scheduleTeamNotification({ kind: 'upgrade', id: upgradeId }, session)
  // A retry reuses the settled purchase and the existing mail reservation.
  const notice = await dispatchUpgradeNotice(upgradeId)
  if (notice === 'failed') throw new Error('Upgrade confirmation was rejected')
  return true
}
