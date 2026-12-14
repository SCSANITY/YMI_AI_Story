import test from 'node:test'
import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

const orderId = '10000000-0000-4000-8000-000000000001'
const trigger = { kind: 'order', id: orderId }
const now = new Date(Date.now() - 5000).toISOString()
const original = {
  livemode: true,
  mode: 'payment',
  id: 'cs_order',
  metadata: { order_id: orderId },
  status: 'complete',
  payment_status: 'paid',
  payment_intent: 'pi_order',
  amount_total: 5700,
  currency: 'usd',
}
const upgraded = (n) => ({
  ...original,
  metadata: { book_upgrade_id: 'up' + n },
  id: 'cs_' + n,
  payment_intent: { id: 'pi_' + n },
  amount_total: 1500,
})
class Rejected extends Error {}

function fixture() {
  const env = {
    VERCEL_ENV: 'production',
    TEAM_ORDER_NOTIFICATION_START_AT: new Date(Date.now() - 3600000).toISOString(),
    TEAM_ORDER_NOTIFICATION_EMAILS: 'One@example.test, two@example.test,one@example.test',
  }
  const events = [],
    sent = [],
    lookups = []
  const upgrades = [1, 2].map((n) => ({
    upgrade_id: 'up' + n,
    paid_at: now,
    cart_item_id: 'line' + n,
    amount_minor: 1500,
    currency: 'USD',
    source_package: 'basic',
    target_package: 'supreme',
    payment_ref: 'pi_' + n,
    checkout_session_id: 'cs_' + n,
  }))
  const tables = {
    email_events: events,
    orders: [
      {
        order_id: orderId,
        order_status: 'paid',
        payment_id: 'p1',
        customer_id: 'customer',
        display_id: 'YMI-123',
        email: 'buyer@example.test',
        checkout_session_id: 'cs_order',
        shipping_rate_snapshot: {
          originalShippingAmountUsd: 10,
          methodName: 'Standard',
          city: 'do-not-include',
        },
        shipping_amount_usd: 8,
        shipping_discount_amount_usd: 3,
        multi_book_discount_amount_usd: 3,
        discount_amount_usd: 5,
        applied_product_discount_instrument_id: 'promo',
        applied_shipping_discount_instrument_id: 'coupon',
        first: 'Test',
        country: 'HK',
      },
    ],
    payments: [
      {
        order_id: orderId,
        payment_id: 'p1',
        provider_ref: 'pi_order',
        status: 'succeeded',
        provider: 'stripe',
        created_at: now,
        amount: 57,
        currency: 'USD',
      },
    ],
    customers: [{ display_name: 'Buyer', customer_id: 'customer' }],
    discount_instruments: [
      {
        instrument_id: 'promo',
        instrument_type: 'promo_code',
        code: 'save5',
        discount_offers: { name: 'Save five' },
      },
      {
        instrument_id: 'coupon',
        instrument_type: 'voucher',
        code: 'do-not-include',
        discount_offers: { name: 'Delivery voucher' },
      },
    ],
    cart_items: [1, 2].map((n) => ({
      order_id: orderId,
      cart_item_id: 'line' + n,
      final_job_id: 'job' + n,
      quantity: 1,
      status: 'ordered',
      price_at_purchase: 30,
      package_type: 'basic',
      creations: { templates: { name: 'Book ' + n }, customize_snapshot: { child_name: 'do-not-include' } },
      book_upgrades: [upgrades[n - 1]],
    })),
    book_upgrades: upgrades,
    final_jobs: [{ order_id: orderId, cart_item_id: 'line1', job_id: 'job1', upgrade_id: 'up1', prints: [] }],
    order_line_voice: [{ order_id: orderId, cart_item_id: 'line1', voice_asset_id: null }],
  }
  const db = {
    from(name) {
      const filters = []
      let insert,
        update,
        one = false
      return {
        select() {
          return this
        },
        order() {
          return this
        },
        limit() {
          return this
        },
        eq(k, v) {
          filters.push((r) => r[k] === v)
          return this
        },
        not(k, _, v) {
          filters.push((r) => r[k] !== v)
          return this
        },
        gt(k, v) {
          filters.push((r) => r[k] > v)
          return this
        },
        gte(k, v) {
          filters.push((r) => r[k] >= v)
          return this
        },
        in(k, v) {
          filters.push((r) => v.includes(r[k]))
          return this
        },
        single() {
          one = true
          return this
        },
        maybeSingle() {
          one = true
          return this
        },
        insert(row) {
          insert = row
          return this
        },
        update(row) {
          update = row
          return this
        },
        then(resolve) {
          if (insert) {
            if (events.some((r) => r.idempotency_key === insert.idempotency_key))
              return resolve({ error: { code: '23505' } })
            const row = { ...insert, email_event_id: 'e' + events.length, created_at: now }
            events.push(row)
            return resolve({ data: row })
          }
          const rows = tables[name].filter((r) => filters.every((f) => f(r)))
          if (update) for (const row of rows) Object.assign(row, update)
          return resolve({ data: one ? rows[0] : rows })
        },
      }
    },
  }
  const faults = new Map()
  const sessions = new Map([[original.id, original], ...[1, 2].map((n) => [upgraded(n).id, upgraded(n)])])
  const mod = loadUi(
    'src/lib/team-notification-server.tsx',
    {
      'server-only': {},
      'node:crypto': crypto,
      './supabaseAdmin': { supabaseAdmin: db },
      '@/lib/supabaseAdmin': { supabaseAdmin: db },
      './stripe': {
        getStripeServer: () => ({
          checkout: {
            sessions: {
              retrieve: async (id) => {
                lookups.push(id)
                return sessions.get(id)
              },
            },
          },
        }),
      },
      '@/components/emails/TeamNotificationEmail': { TeamNotificationEmail: ({ message }) => message },
      '@react-email/render': { render: async (m) => JSON.stringify(m) },
      './email': {
        EmailNotAcceptedError: Rejected,
        sendReservedTeamEmail: async (args) => {
          sent.push(args)
          if (faults.has(args.to)) throw faults.get(args.to)
          return { data: { id: 'receipt' + sent.length } }
        },
      },
    },
    { process: { env } },
  )
  return { ...mod, env, events, sent, lookups, faults, sessions, tables }
}

test('concurrent return + webhook reserve one per normalised mailbox, no customer or child data leakage in event context', async () => {
  const h = fixture()
  await Promise.all([1, 2, 3].map(() => h.deliverTeamNotification(trigger, original)))
  assert.equal(h.events.length, 2)
  assert.deepEqual(h.sent.map((s) => s.to).sort(), ['one@example.test', 'two@example.test'])
  assert.ok(h.events.every((e) => e.status === 'sent' && e.resend_message_id && e.order_id === orderId))
  assert.doesNotMatch(JSON.stringify(h.events), /SAVE5|buyer@|do-not-include|Delivery voucher/)
  const m = JSON.parse(h.sent[0].html)
  assert.equal(m.books[0].edition, 'Hardcover')
  assert.equal(m.orderUrl, 'https://www.ymistory.com/admin/orders?order=' + orderId)
  assert.deepEqual(
    m.payment.map((r) => r.value),
    ['USD 60.00', '− USD 5.00', '− USD 3.00', 'USD 10.00', '− USD 2.00', '− USD 3.00', 'USD 57.00'],
  )
  assert.equal(m.payment[1].note, '優惠碼 · SAVE5')
  assert.equal(m.payment[5].note, '優惠券 · Delivery voucher')
  assert.doesNotMatch(h.sent[0].html, /do-not-include/)
})

test('two upgrades on the same order are independent, including the correct changed book and status', async () => {
  const h = fixture()
  h.tables.book_upgrades[0].paid_at = new Date(Date.now() - 20000).toISOString()
  for (const n of [1, 2, 1]) await h.deliverTeamNotification({ kind: 'upgrade', id: 'up' + n }, upgraded(n))
  assert.equal(h.sent.length, 4)
  const a = JSON.parse(h.sent[0].html),
    b = JSON.parse(h.sent[2].html)
  assert.equal(a.books[0].upgraded, true)
  assert.equal(a.books[1].edition, 'Hardcover')
  assert.equal(a.production[1].value, 'Awaiting Customer')
  assert.equal(a.payment.at(-1).value, 'USD 72.00')
  assert.equal(b.books[0].edition, 'Signature Voice')
  assert.equal(b.books[1].upgraded, true)
  assert.equal(b.payment.at(-1).value, 'USD 87.00')
  assert.match(h.sent[2].html, /SAVE5/)
})

test('no test, historic, cancelled, unconfigured or preview sends; wrong amount, intent or binding fail closed', async () => {
  for (const patch of [
    { VERCEL_ENV: 'preview' },
    { TEAM_ORDER_NOTIFICATION_EMAILS: '' },
    { TEAM_ORDER_NOTIFICATION_START_AT: new Date().toISOString() },
  ]) {
    const h = fixture()
    Object.assign(h.env, patch)
    await h.deliverTeamNotification(trigger, original)
    assert.equal(h.sent.length, 0)
  }
  const h = fixture()
  await h.deliverTeamNotification(trigger, { ...original, livemode: false })
  for (const patch of [
    { payment_status: 'unpaid' },
    { payment_intent: 'pi_other' },
    { amount_total: 10 },
    { metadata: { order_id: 'other' } },
  ])
    await assert.rejects(h.deliverTeamNotification(trigger, { ...original, ...patch }))
  h.tables.orders[0].order_status = 'cancelled'
  await h.deliverTeamNotification(trigger, original)
  assert.equal(h.sent.length, 0)
  h.env.TEAM_ORDER_NOTIFICATION_START_AT = ''
  await assert.rejects(h.deliverTeamNotification(trigger, original))
})

test('recovery repairs a missing live send, skips test sessions and never resends confirmed recipients', async () => {
  const h = fixture()
  h.sessions.set('cs_2', { ...upgraded(2), livemode: false })
  const result = await h.recoverTeamNotifications()
  assert.equal(result.failed, 0)
  assert.equal(h.sent.length, 4)
  assert.equal(h.events.filter((e) => e.email_key === 'team_new_order').length, 2)
  await h.recoverTeamNotifications()
  assert.equal(h.sent.length, 4)
  assert.equal(h.lookups.filter((x) => x === 'cs_order').length, 1)
})

test('only a definitive rejection is eligible for recovery, pending is kept for investigation', async () => {
  const h = fixture()
  h.faults.set('one@example.test', new Rejected())
  h.faults.set('two@example.test', new Error('ambiguous'))
  await assert.rejects(h.deliverTeamNotification(trigger, original))
  assert.deepEqual(h.events.map((e) => e.status).sort(), ['failed', 'pending'])
  h.faults.clear()
  await h.deliverTeamNotification(trigger, original)
  assert.equal(h.sent.length, 2)
  await h.deliverTeamNotification(trigger)
  assert.equal(h.sent.length, 3)
  assert.equal(h.sent[2].to, 'one@example.test')
  assert.equal(h.sent[2].idempotencyKey, h.sent[0].idempotencyKey)
})

test('one unavailable member does not suppress the other, and a removed mailbox is never retried', async () => {
  const h = fixture()
  h.faults.set('one@example.test', new Rejected())
  await assert.rejects(h.deliverTeamNotification(trigger, original))
  assert.equal(h.events.find(e => e.to_email === 'two@example.test').status, 'sent')
  h.env.TEAM_ORDER_NOTIFICATION_EMAILS = 'two@example.test'
  await h.deliverTeamNotification(trigger)
  assert.equal(h.sent.length, 2)
})

test('cron requires internal authorization and does not return recipient or exception data', async () => {
  let calls = 0
  const { GET } = loadUi('app/api/internal/cron/team-notifications/route.ts', {
    '@/lib/internal-request-auth': { isInternalRequestAuthorized: request => request.headers.has('x-internal') },
    '@/lib/team-notification-server': { recoverTeamNotifications: async () => {
      calls++
      throw new Error('private@example.test')
    } },
  })
  assert.equal((await GET(new Request('https://example.test'))).status, 401)
  assert.equal(calls, 0)
  const failed = await GET(new Request('https://example.test', { headers: { 'x-internal': 'ok' }}))
  assert.equal(failed.status, 503)
  assert.doesNotMatch(await failed.text(), /private@example/)
})

test('after hook is opt-in and a scheduling outage cannot fail settlement', () => {
  let attempts = 0
  const env = { VERCEL_ENV: 'production', TEAM_ORDER_NOTIFICATION_EMAILS: 'test@example.test' }
  const { scheduleTeamNotification } = loadUi(
    'src/lib/team-notification-schedule.ts',
    {
      'next/server': {
        after() {
          attempts++
          throw new Error('offline')
        },
      },
    },
    { process: { env }, console: { error() {} } },
  )
  scheduleTeamNotification(trigger, { livemode: false })
  scheduleTeamNotification(trigger, original)
  assert.equal(attempts, 1)
})
