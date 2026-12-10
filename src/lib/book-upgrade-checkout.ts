import 'server-only'
import type Stripe from 'stripe'
import { createHash } from 'node:crypto'
import { upgradeTotal } from '@/lib/book-upgrade-offer'
import { normalizeCheckoutCurrency } from '@/lib/locale-pricing'
import { getSiteUrl } from '@/lib/site-url'
import { getStripeServer } from '@/lib/stripe'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export type Purchase = { orderId: string; itemId: string; customerId: string; launch: string; proof?: { source: string; revision: number } }
type Reservation = {
  id: string; session: string | null; createdAt: string; currency: string; amount: number
}
type Snapshot = {
  source: string; revision: number; quantity: number; currency: string; priceVersion: number
  unitHkdMinor: number; deliveredAt: string
  active: (Reservation & { unitHkdMinor: number; priceVersion: number }) | null
}
type Input = { action: 'quote' | 'start' | 'cancel'; currency?: unknown; version?: unknown; attempt?: unknown }

export class UpgradeConflict extends Error {}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabaseAdmin.rpc(name, args)
  if (error?.code === 'PT409' || (!error && !data)) throw new UpgradeConflict('upgrade_unavailable')
  if (error) throw new Error('Upgrade request failed')
  return data
}

export function priceUpgrade(snapshot: Snapshot, requested?: unknown) {
  const { active, quantity } = snapshot
  const selected = requested ?? active?.currency ?? snapshot.currency
  const currency = normalizeCheckoutCurrency(selected)
  if (typeof selected !== 'string' || currency !== selected.toUpperCase()) throw new UpgradeConflict('invalid_currency')
  if (active && active.currency !== currency) throw new UpgradeConflict('cancel_checkout_first')
  const unitHkdMinor = active?.unitHkdMinor ?? snapshot.unitHkdMinor
  const totalHkd = unitHkdMinor * quantity
  if (!Number.isSafeInteger(totalHkd) || totalHkd <= 0) throw new UpgradeConflict('invalid_price')
  const totalMinor = active?.amount ?? upgradeTotal(unitHkdMinor, quantity, currency)
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) throw new UpgradeConflict('invalid_price')
  const version = createHash('sha256').update(JSON.stringify([
    snapshot.source, snapshot.revision, snapshot.deliveredAt, active?.priceVersion ?? snapshot.priceVersion,
    unitHkdMinor, quantity, currency, totalMinor,
  ])).digest('hex')
  return { quantity, unitHkdMinor, currency, totalMinor, version, attempt: active?.id ?? null }
}

type CheckoutBinding = Pick<Reservation, 'id' | 'session' | 'amount' | 'currency'>

function verifySession(session: Stripe.Checkout.Session, reservation: CheckoutBinding) {
  if (session.metadata?.book_upgrade_id !== reservation.id || session.mode !== 'payment' ||
      (reservation.session && session.id !== reservation.session) ||
      session.amount_total !== reservation.amount || session.currency?.toUpperCase() !== reservation.currency) {
    throw new UpgradeConflict('checkout_mismatch')
  }
}

function paymentInFlight(session: Stripe.Checkout.Session) {
  const intent = session.payment_intent
  return session.status === 'complete' || session.payment_status !== 'unpaid' ||
    !!intent && (typeof intent === 'string' || ['processing', 'succeeded', 'requires_capture'].includes(intent.status))
}

// Only the signed payment event can settle the purchase.
export async function upgradePaymentPending(binding: CheckoutBinding) {
  if (!binding.session) return false
  const session = await getStripeServer().checkout.sessions.retrieve(binding.session, { expand: ['payment_intent'] })
  verifySession(session, binding)
  return paymentInFlight(session)
}

async function closeCheckout(stripe: Stripe, session: Stripe.Checkout.Session, reservation: Reservation) {
  verifySession(session, reservation)
  if (paymentInFlight(session)) throw new UpgradeConflict('payment_unresolved')
  if (session.status === 'open') {
    await stripe.checkout.sessions.expire(session.id)
  }
  const current = await stripe.checkout.sessions.retrieve(session.id, { expand: ['payment_intent'] })
  verifySession(current, reservation)
  const intent = current.payment_intent
  if (current.id !== session.id || current.status !== 'expired' || current.payment_status !== 'unpaid' ||
      (intent && (typeof intent === 'string' || intent.status !== 'canceled'))) {
    throw new UpgradeConflict('payment_unresolved')
  }
  if (reservation.session) {
    await rpc('close_unpaid_book_upgrade', { p_upgrade: reservation.id, p_session: current.id })
  } else {
    await rpc('close_unbound_book_upgrade', { p_upgrade: reservation.id })
  }
}

async function createSession(stripe: Stripe, purchase: Purchase, reservation: Reservation, cutoff: number) {
  const metadata = { book_upgrade_id: reservation.id }
  const returnUrl = getSiteUrl() + '/orders/' + purchase.orderId + '/upgrade?item=' + purchase.itemId
  // Freeze every Stripe parameter across retries. Leave a minute for network latency
  // above Stripe's 30-minute minimum, capped by the absolute payment deadline.
  const expires = Math.min(Date.parse(reservation.createdAt) + 31 * 60000, cutoff + 30 * 60000)
  try {
    return await stripe.checkout.sessions.create({
      mode: 'payment', adaptive_pricing: { enabled: false },
      metadata, payment_intent_data: { metadata },
      success_url: returnUrl + '&result=success', cancel_url: returnUrl + '&result=cancel',
      expires_at: Math.floor(expires / 1000),
      line_items: [{
        quantity: 1,
        price_data: {
          currency: reservation.currency.toLowerCase(), unit_amount: reservation.amount,
          product_data: { name: 'Hardcover + Voice upgrade' },
        },
      }],
    }, { idempotencyKey: 'book_upgrade_checkout:' + reservation.id })
  } catch (error) {
    // A network error, conflict or provider outage can conceal a created session.
    if (error && typeof error === 'object' && 'type' in error && error.type === 'StripeInvalidRequestError' &&
        'statusCode' in error && error.statusCode === 400) {
      await rpc('close_unbound_book_upgrade', { p_upgrade: reservation.id })
    }
    throw error
  }
}

function purchaseScope(purchase: Purchase) {
  return {
    p_order: purchase.orderId, p_item: purchase.itemId, p_customer: purchase.customerId, p_launch: purchase.launch,
  }
}

export async function readUpgradeSnapshot(purchase: Purchase) {
  const snapshot = await rpc<Snapshot>('read_book_upgrade_quote', purchaseScope(purchase))
  const proof = purchase.proof
  if (proof && (snapshot.source !== proof.source || snapshot.revision !== proof.revision)) {
    throw new UpgradeConflict('proof_changed')
  }
  return snapshot
}

export async function bookUpgradeCheckout(purchase: Purchase, input: Input) {
  const scope = purchaseScope(purchase)
  const snapshot = await readUpgradeSnapshot(purchase)
  const active = snapshot.active
  if (input.action === 'cancel') {
    if (!active?.session || active.id !== input.attempt) throw new UpgradeConflict('checkout_changed')
    const stripe = getStripeServer()
    const session = await stripe.checkout.sessions.retrieve(active.session, { expand: ['payment_intent'] })
    await closeCheckout(stripe, session, active)
    return { canceled: true }
  }
  const quote = priceUpgrade(snapshot, input.currency)
  if (input.action === 'quote') return { quote, deliveredAt: snapshot.deliveredAt }
  if (input.action !== 'start' || input.version !== quote.version ||
      (input.attempt != null && input.attempt !== active?.id)) throw new UpgradeConflict('quote_changed')
  const cutoff = Date.parse(snapshot.deliveredAt) + 54 * 3600000
  const stripe = getStripeServer()
  const reservation = await rpc<Reservation>('reserve_book_upgrade', {
    ...scope, p_expected: snapshot, p_currency: quote.currency, p_amount: quote.totalMinor,
  })
  // An idempotent create can replay the original open response after expiry.
  const sessionId = reservation.session ?? (await createSession(stripe, purchase, reservation, cutoff)).id
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] })
  if (session.id !== sessionId) throw new UpgradeConflict('checkout_mismatch')
  verifySession(session, reservation)
  if (session.status === 'expired' || session.created * 1000 >= cutoff) {
    await closeCheckout(stripe, session, reservation)
    throw new UpgradeConflict('checkout_expired')
  }
  if (session.status !== 'open' || paymentInFlight(session) || !session.url) {
    throw new UpgradeConflict('payment_unresolved')
  }
  if (!reservation.session) {
    await rpc('bind_book_upgrade_checkout', {
      p_upgrade: reservation.id, p_session: session.id, p_created: new Date(session.created * 1000).toISOString(),
    })
  }
  return { url: session.url, attempt: reservation.id }
}
