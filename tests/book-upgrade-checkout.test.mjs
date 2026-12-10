import test from 'node:test'
import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

const orderId = crypto.randomUUID()
const itemId = crypto.randomUUID()
const customerId = crypto.randomUUID()
const launch = '2020-01-01T00:00:00Z'
const now = Math.floor(Date.now() / 1000)

function fixture() {
  const snapshot = {
    source: crypto.randomUUID(), revision: 1, quantity: 3, currency: 'HKD', priceVersion: 1,
    unitHkdMinor: 20000, deliveredAt: new Date((now - 53 * 3600 - 3590) * 1000).toISOString(), active: null,
  }
  const calls = []
  const db = {
    from(table) {
      assert.equal(table, 'orders')
      return {
        select(fields) { assert.equal(fields, 'customer_id'); return this },
        eq(field, value) { assert.equal(field, 'order_id'); assert.equal(value, orderId); return this },
        async maybeSingle() { return { data: { customer_id: customerId } } },
      }
    },
    async rpc(name, args) {
      calls.push(name)
      if (name === 'read_book_upgrade_quote') {
        assert.equal(args.p_customer, customerId)
        assert.equal(args.p_item, itemId)
        return { data: structuredClone(snapshot) }
      }
      if (name === 'reserve_book_upgrade') {
        snapshot.active ??= {
          id: crypto.randomUUID(), createdAt: new Date(now * 1000).toISOString(), session: null,
          currency: args.p_currency, amount: args.p_amount, unitHkdMinor: snapshot.unitHkdMinor, priceVersion: 1,
        }
        return { data: structuredClone(snapshot.active) }
      }
      if (name === 'bind_book_upgrade_checkout') snapshot.active.session = args.p_session
      else if (name === 'close_unpaid_book_upgrade' || name === 'close_unbound_book_upgrade') snapshot.active = null
      else assert.fail(name)
      return { data: true }
    },
  }
  const attempts = []
  const session = {
    id: 'cs_test', mode: 'payment', status: 'open', payment_status: 'unpaid',
    created: now, payment_intent: null, url: 'https://example.invalid/pay',
  }
  const sessions = {
    async create(params, options) {
      attempts.push({ params, options })
      const price = params.line_items[0].price_data
      Object.assign(session, { metadata: params.metadata, amount_total: price.unit_amount, currency: price.currency })
      return session
    },
    async retrieve(id) { assert.equal(id, session.id); return session },
    async expire() { session.status = 'expired' },
  }
  const env = { BOOK_UPGRADE_LAUNCH_AT: launch, SITE_URL: 'https://example.invalid' }
  const owner = {
    resolveCheckoutOwner: async () => ({ ownerType: 'customer', customerId }),
    requireCheckoutOrderAccess: async () => ({ order_id: orderId, customer_id: customerId }),
    checkoutOwnerErrorResponse: () => null,
  }
  const route = loadUi('app/api/orders/[orderId]/upgrade/route.ts', {
    'server-only': {}, 'node:crypto': crypto, 'next/server': { NextResponse: Response },
    '@/lib/checkout-owner': owner, '@/lib/supabaseAdmin': { supabaseAdmin: db },
    '@/lib/stripe': { getStripeServer: () => ({ checkout: { sessions } }) },
  }, { process: { env }, URL, URLSearchParams, Buffer })
  async function post(action, fields = {}) {
    const result = await route.POST(new Request('https://example.invalid/api', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, itemId, ...fields }),
    }), { params: Promise.resolve({ orderId }) })
    assert.match(result.headers.get('Cache-Control'), /no-store/)
    return { status: result.status, ...await result.json() }
  }
  return { post, snapshot, session, sessions, attempts, calls, env, owner }
}

test('quote uses the whole purchase and existing currency rounding without creating a reservation', async () => {
  const h = fixture()
  for (const [currency, expected] of [['HKD',60000], ['USD',7692], ['JPY',11462], ['KRW',102308]]) {
    const { quote } = await h.post('quote', { currency, amount: 1, quantity: 1 })
    assert.equal(quote.totalMinor, expected)
    assert.equal(quote.quantity, 3)
  }
  assert.equal((await h.post('quote', { currency: 'XXX' })).status, 409)
  assert.equal(h.snapshot.active, null)
  h.snapshot.currency = 'CNY'
  assert.equal((await h.post('quote')).quote.currency, 'CNY')
})

test('Checkout commits the exact quote, scopes both Stripe objects and caps the late window', async () => {
  const h = fixture()
  const { quote } = await h.post('quote')
  const started = await h.post('start', quote)
  assert.equal(started.url, h.session.url)
  const { params, options } = h.attempts[0]
  assert.equal(params.success_url, 'https://example.invalid/orders/' + orderId + '/upgrade?item=' + itemId + '&result=success')
  assert.equal(params.cancel_url, 'https://example.invalid/orders/' + orderId + '/upgrade?item=' + itemId + '&result=cancel')
  assert.deepEqual(Object.keys(params.metadata), ['book_upgrade_id'])
  assert.equal(params.payment_intent_data.metadata.book_upgrade_id, started.attempt)
  assert.equal(params.line_items[0].price_data.unit_amount, 60000)
  assert.equal(params.expires_at, now + 1810)
  assert.equal(options.idempotencyKey, 'book_upgrade_checkout:' + started.attempt)
  assert.equal((await h.post('start', quote)).url, started.url)
  assert.equal(h.attempts.length, 1)
  assert.equal((await h.post('quote', { currency: 'USD' })).status, 409)
  assert.equal((await h.post('cancel', { attempt: 'stale' })).status, 409)
  assert.equal((await h.post('cancel', started)).canceled, true)
  assert.equal((await h.post('quote', { currency: 'USD' })).quote.totalMinor, 7692)
})

test('a stale device cannot expire checkout while payment is processing elsewhere', async () => {
  const h = fixture()
  const started = await h.post('start', (await h.post('quote')).quote)
  let expanded = false
  h.sessions.retrieve = async (_, options) => {
    expanded = options?.expand?.includes('payment_intent')
    return { ...h.session, payment_intent: { status: 'processing' } }
  }
  assert.equal((await h.post('cancel', started)).status, 409)
  assert.equal(expanded, true)
  assert.equal(h.session.status, 'open')
  assert.equal(h.snapshot.active.id, started.attempt)
})

test('recheck after cancel refuses a payment that won the race', async () => {
  const h = fixture()
  const started = await h.post('start', (await h.post('quote')).quote)
  h.sessions.expire = async () => { h.session.payment_status = 'paid' }
  assert.equal((await h.post('cancel', started)).status, 409)
  assert.equal(h.snapshot.active.id, started.attempt)
})

test('definite failure frees an unbound attempt, transport uncertainty retries the same parameters', async () => {
  const h = fixture()
  const { quote } = await h.post('quote')
  const create = h.sessions.create
  h.sessions.create = async (...args) => { await create(...args); throw new Error('timeout') }
  assert.equal((await h.post('start', quote)).status, 503)
  assert.ok(h.snapshot.active)
  h.sessions.create = create
  assert.equal((await h.post('start', quote)).url, h.session.url)
  assert.deepEqual(h.attempts[0], h.attempts[1])
  const rejected = fixture()
  rejected.sessions.create = async () => {
    throw Object.assign(new Error('invalid'), { type: 'StripeInvalidRequestError', statusCode: 400 })
  }
  await rejected.post('start', (await rejected.post('quote')).quote)
  assert.equal(rejected.snapshot.active, null)
})

test('reject a stale quote and release only after verified late expiry', async () => {
  const h = fixture()
  const { quote } = await h.post('quote')
  h.snapshot.revision++
  assert.equal((await h.post('start', quote)).status, 409)
  assert.equal(h.attempts.length, 0)
  h.session.created = now + 10
  assert.equal((await h.post('start', (await h.post('quote')).quote)).status, 409)
  assert.equal(h.session.status, 'expired')
  assert.equal(h.snapshot.active, null)
})

test('inactive launch and missing identity cannot reserve', async () => {
  const h = fixture()
  delete h.env.BOOK_UPGRADE_LAUNCH_AT
  assert.equal((await h.post('quote')).status, 404)
  h.env.BOOK_UPGRADE_LAUNCH_AT = launch
  h.owner.resolveCheckoutOwner = async () => null
  assert.equal((await h.post('start', { customerId })).status, 401)
  assert.deepEqual(h.calls, [])
})

test('a stale Stripe create response cannot publish a URL that has already expired', async () => {
  const h = fixture()
  h.sessions.retrieve = async () => ({ ...h.session, status: 'expired' })
  const result = await h.post('start', (await h.post('quote')).quote)
  assert.equal(result.status, 409)
  assert.equal(result.url, undefined)
  assert.equal(h.snapshot.active, null)
})

test('email grant is restricted to one order, line and current proof, without account access', async () => {
  const h = fixture()
  h.owner.resolveCheckoutOwner = async () => null
  h.env.BOOK_UPGRADE_LINK_SECRET = crypto.randomBytes(32).toString('hex')
  const links = loadUi('src/lib/book-upgrade-link.ts', { 'server-only': {}, 'node:crypto': crypto },
    { process: { env: h.env }, URL, URLSearchParams, Buffer })
  const url = new URL(links.upgradeLink({ orderId, itemId, source: h.snapshot.source, revision: 1 }))
  assert.equal(url.search, '')
  const grant = new URLSearchParams(url.hash.slice(1)).get('grant')
  assert.ok(grant)
  assert.equal(links.verifyUpgradeLink(crypto.randomUUID(), itemId, grant), null)
  assert.equal((await h.post('quote')).status, 401)
  assert.equal((await h.post('quote', { grant, itemId: crypto.randomUUID() })).status, 403)
  assert.equal((await h.post('quote', { grant: grant + 'x' })).status, 403)
  assert.equal(h.calls.length, 0)
  const { quote } = await h.post('quote', { grant })
  assert.equal(quote.totalMinor, 60000)
  h.snapshot.revision++
  assert.equal((await h.post('start', { grant, version: quote.version })).status, 409)
  h.snapshot.revision--
  const result = await h.post('start', { grant, version: quote.version })
  assert.equal(result.status, 200)
  h.snapshot.source = crypto.randomUUID()
  assert.equal((await h.post('cancel', { grant, attempt: h.snapshot.active.id })).status, 409)
  assert.equal(h.session.status, 'open')
})
