import test from 'node:test'
import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

const orderId = crypto.randomUUID()
const itemId = crypto.randomUUID()
const customerId = crypto.randomUUID()
const proof = { source: crypto.randomUUID(), revision: 2 }
const launch = '2020-01-01T00:00:00Z'
const purchase = { orderId, itemId, customerId, proof, launch }

function fixture() {
  const state = {
    snapshot: { ...proof, deliveredAt: new Date().toISOString(), quantity: 2, currency: 'HKD', unitHkdMinor: 20000, active: null },
    session: null, reads: 0, receipt: null, tables: [], signed: 0,
  }
  const db = {
    async rpc(name, args) {
      assert.equal(name, 'read_book_upgrade_quote')
      assert.equal(args.p_customer, customerId)
      assert.equal(args.p_order, orderId)
      return { data: args.p_item === itemId ? state.snapshot : null }
    },
    from(table) {
      state.tables.push(table)
      const filters = {}
      return {
        select() { return this },
        eq(key, value) { filters[key] = value; return this },
        is(field, value) {
          assert.deepEqual([field, value], ['expired_at', null])
          return this
        },
        async maybeSingle() {
          assert.equal(filters.cart_item_id, itemId)
          if (table === 'book_upgrades') {
            assert.equal(filters.source_final_id, proof.source)
            assert.equal(filters.source_revision, proof.revision)
            return { data: state.receipt }
          }
          assert.equal(table, 'cart_items')
          assert.equal(filters.order_id, orderId)
          assert.equal(filters.customer_id, customerId)
          return { data: { creations: { preview_job_id: 'preview', customize_snapshot: { edition: 'original' },
            templates: { name: 'Winter' } } } }
        },
      }
    },
  }
  const api = loadUi('src/lib/book-upgrade-review.ts', {
    'server-only': {}, 'node:crypto': crypto, '@/lib/supabaseAdmin': { supabaseAdmin: db },
    '@/lib/stripe': { getStripeServer: () => ({ checkout: { sessions: {
      async retrieve(id) {
        assert.equal(id, 'cs_bound')
        state.reads++
        return state.session
      },
    } } }) }, './supabaseAdmin': { supabaseAdmin: db },
    './order-covers': {
      createGeneratedPreviewCoverMap: async () => { state.signed++; return new Map() },
      getGeneratedPreviewCover: (_, id) => ({ url: 'cover/' + id }),
    },
  }, { URL, URLSearchParams, Buffer, process: { env: {
    BOOK_UPGRADE_LAUNCH_AT: launch, BOOK_UPGRADE_LINK_SECRET: crypto.randomBytes(32).toString('hex'),
    SITE_URL: 'https://example.test',
  } } })
  return { state, ...api }
}

test('only an eligible purchase gets its own proof entry and countdown', async () => {
  const { orderUpgradeEntries, state } = fixture()
  const line = { cart_item_id: itemId, package_type: 'basic', pdf_published: true }
  const order = { order_id: orderId, customer_id: customerId, created_at: '2021-01-01',
    items: [line, { ...line, cart_item_id: crypto.randomUUID() }] }
  const entries = await orderUpgradeEntries(order)
  assert.deepEqual(Object.keys(entries), [itemId])
  const url = new URL(entries[itemId].href)
  assert.equal(url.pathname, '/orders/' + orderId + '/upgrade')
  assert.equal(url.search, '')
  assert.equal(new URLSearchParams(url.hash.slice(1)).get('item'), itemId)
  assert.equal(entries[itemId].deliveredAt, state.snapshot.deliveredAt)
  assert.equal(Object.keys(await orderUpgradeEntries({ ...order, created_at: '2019-12-01' })).length, 0)
  line.print_released = true
  assert.equal(Object.keys(await orderUpgradeEntries(order)).length, 0)
})

test('available proof shows the purchased book only, then refuses a replaced revision', async () => {
  const { reviewUpgrade, state } = fixture()
  const result = await reviewUpgrade(purchase)
  assert.equal(result.quote.totalMinor, 40000)
  assert.equal(result.title, 'Winter')
  assert.equal(result.original, true)
  assert.equal(result.cover, 'cover/preview')
  state.snapshot.revision++
  await assert.rejects(reviewUpgrade(purchase), /proof_changed/)
  assert.equal(state.signed, 1)
})

test('expired and paid links never read child details or sign a cover again', async () => {
  const { reviewUpgrade, state } = fixture()
  state.snapshot = null
  assert.equal((await reviewUpgrade(purchase)).status, 'unavailable')
  state.receipt = { paid_at: new Date().toISOString(), amount_minor: 5128, currency: 'USD', quantity: 2, unit_hkd_minor: 20000 }
  const result = await reviewUpgrade(purchase)
  assert.equal(result.status, 'paid')
  assert.equal(result.quote.totalMinor, 5128)
  assert.deepEqual(Object.keys(result).sort(), ['quote', 'status'])
  assert.deepEqual(state.tables, ['book_upgrades', 'book_upgrades'])
  assert.equal(state.signed, 0)
})

test('another device sees payment processing across cutoff until the signed event settles it', async () => {
  const { reviewUpgrade, state } = fixture()
  const id = crypto.randomUUID()
  state.snapshot.active = { id, session: 'cs_bound', amount: 40000, currency: 'HKD', unitHkdMinor: 20000 }
  state.session = { id: 'cs_bound', metadata: { book_upgrade_id: id }, mode: 'payment',
    amount_total: 40000, currency: 'hkd', status: 'open', payment_status: 'unpaid' }
  assert.equal((await reviewUpgrade(purchase)).quote.attempt, id)
  state.session.payment_intent = { status: 'processing' }
  assert.equal((await reviewUpgrade(purchase)).status, 'pending')
  Object.assign(state.session, { status: 'complete', payment_status: 'paid', payment_intent: null })
  assert.equal((await reviewUpgrade(purchase)).status, 'pending')
  state.snapshot = null
  state.receipt = { upgrade_id: id, checkout_session_id: 'cs_bound', amount_minor: 40000, currency: 'HKD' }
  assert.equal((await reviewUpgrade(purchase)).status, 'pending')
  state.session.amount_total++
  await assert.rejects(reviewUpgrade(purchase), /checkout_mismatch/)
  Object.assign(state.session, { amount_total: 40000, status: 'expired', payment_status: 'unpaid' })
  assert.equal((await reviewUpgrade(purchase)).status, 'unavailable')
  state.receipt.paid_at = new Date().toISOString()
  assert.equal((await reviewUpgrade(purchase)).status, 'paid')
  assert.equal(state.reads, 6)
  assert.equal(state.signed, 1)
})
