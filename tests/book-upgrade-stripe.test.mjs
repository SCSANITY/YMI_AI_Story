import assert from 'node:assert/strict'
import test from 'node:test'
import Stripe from 'stripe'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

const upgradeId = '00000000-0000-4000-8000-000000000001'
const secret = 'local-signature-fixture'
const metadata = { book_upgrade_id: upgradeId, order_id: 'original' }
const paid = { id: 'pi_test', status: 'succeeded', currency: 'hkd', amount_received: 20000, metadata }

function fixture() {
  const calls = []
  const session = {
    id: 'cs_test', status: 'complete', payment_status: 'paid', mode: 'payment', livemode: false,
    payment_intent: { ...paid }, metadata, created: 1000, amount_total: 20000, currency: 'hkd',
  }
  const quote = { checkout_session_id: session.id, amount_minor: 20000, currency: 'HKD' }
  const stripe = new Stripe('sk_test_local_fixture')
  stripe.checkout.sessions.retrieve = async id => {
    assert.equal(id, session.id)
    return session
  }
  const db = {
    from(name) {
      calls.push(name)
      return {
        select() { return this },
        eq(column, value) {
          assert.equal(column, 'upgrade_id')
          assert.equal(value, upgradeId)
          return this
        },
        async maybeSingle() { return { data: quote } },
      }
    },
    async rpc(name, args) {
      calls.push({ name, args })
      return { data: name === 'settle_book_upgrade' ? 'voice-final' : true }
    },
  }
  const mail = { async dispatchUpgradeNotice(id) { calls.push(id); return 'sent' } }
  const route = loadUi('app/api/webhooks/stripe/route.ts', {
    'server-only': {}, 'next/server': { NextResponse: Response },
    '@/lib/stripe': { getStripeServer: () => stripe }, '@/lib/supabaseAdmin': { supabaseAdmin: db },
    '@/lib/book-upgrade-notice': mail, '@/lib/orderFulfillment': {}, '@/lib/shipping-address': {},
    '@/lib/discounts': {}, '@/lib/checkout-session-lock': {}, '@/lib/locale-pricing': {},
  }, { process: { env: { STRIPE_WEBHOOK_SECRET: secret } } })
  async function send(type = 'payment_intent.succeeded', object = paid, signingSecret = secret) {
    const payload = JSON.stringify({ type, created: 2800, livemode: false, data: { object } })
    const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: signingSecret })
    return route.POST(new Request('https://example.invalid/api/webhooks/stripe', {
      method: 'POST', headers: { 'stripe-signature': signature }, body: payload,
    }))
  }
  return { session, quote, calls, send, db, mail }
}

test('signed success settles with Stripe timestamps and only then dispatches the reserved mail', async () => {
  const h = fixture()
  assert.equal((await h.send()).status, 200)
  assert.deepEqual(structuredClone(h.calls), ['book_upgrades', {
    name: 'settle_book_upgrade', args: {
      p_upgrade: upgradeId, p_session: 'cs_test', p_payment: 'pi_test', p_amount: 20000, p_currency: 'HKD',
      p_session_created: '1970-01-01T00:16:40.000Z', p_paid: '1970-01-01T00:46:40.000Z',
    },
  }, upgradeId])
})

test('unsigned, ordinary and out-of-order events cannot trigger upgrade or replay the original order', async () => {
  const h = fixture()
  assert.equal((await h.send(undefined, paid, 'wrong')).status, 400)
  assert.equal((await h.send(undefined, { ...paid, metadata: {} })).status, 200)
  for (const type of ['checkout.session.completed', 'checkout.session.async_payment_succeeded']) {
    assert.equal((await h.send(type, h.session)).status, 200)
  }
  assert.deepEqual(h.calls, [])
})

test('mismatched receipts and sessions stop before settlement', async () => {
  for (const change of [
    h => { h.session.metadata = {} },
    h => { h.session.livemode = true },
    h => { h.session.payment_intent.id = 'other' },
    h => { h.session.payment_status = 'unpaid' },
    h => { h.quote.currency = 'USD' },
    h => { h.quote.amount_minor = 1 },
    h => { h.quote.expired_at = 'closed' },
  ]) {
    const h = fixture()
    change(h)
    assert.equal((await h.send()).status, 500)
    assert.deepEqual(h.calls, ['book_upgrades'])
  }
})

test('only confirmed unpaid expiry closes a reservation', async () => {
  const h = fixture()
  const expire = () => h.send('checkout.session.expired', h.session)
  assert.equal((await expire()).status, 200)
  Object.assign(h.session, { status: 'expired', payment_status: 'unpaid' })
  assert.equal((await expire()).status, 500)
  assert.deepEqual(h.calls, ['book_upgrades', 'book_upgrades'])
  h.session.payment_intent = null
  assert.equal((await expire()).status, 200)
  assert.equal(h.calls.at(-1).name, 'close_unpaid_book_upgrade')
})

test('signed expiry recovers an unpublished Checkout without admitting an unbound payment', async () => {
  const h = fixture()
  h.quote.checkout_session_id = null
  assert.equal((await h.send()).status, 500)
  Object.assign(h.session, { status: 'expired', payment_status: 'unpaid', payment_intent: null })
  assert.equal((await h.send('checkout.session.expired', h.session)).status, 200)
  assert.equal(h.calls.at(-1).name, 'close_unbound_book_upgrade')
})

test('failed settlement never dispatches, uncertain mail acceptance is not retried', async () => {
  const h = fixture()
  h.db.rpc = async () => ({ error: { code: 'PT409' } })
  assert.equal((await h.send()).status, 500)
  assert.deepEqual(h.calls, ['book_upgrades'])
  const retry = fixture()
  retry.mail.dispatchUpgradeNotice = async () => 'awaiting_confirmation'
  assert.equal((await retry.send()).status, 200)
})
