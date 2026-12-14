import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

const { orderAttention, quantity } = loadUi('components/admin/sections/orders/attention.ts')
test('Attention queues count each open order once per reason, including at the reply deadline', () => {
  const order = {
    order_status: 'paid',
    book_progress_manual: true,
    production_progress: { missingJobCount: 1 },
    books: [
      { replyDueAt: 50, voiceNeeded: true },
      { replyDueAt: 60, voiceNeeded: true, upgrade: { stage: 'Preparing Voice PDF' } },
    ],
  }
  assert.deepEqual(
    [...orderAttention(order, 50)],
    ['due', 'voice', 'manual', 'reply', 'production', 'upgrade'],
  )
  assert.deepEqual([...orderAttention(order, 60)], ['due', 'voice', 'manual', 'production', 'upgrade'])
  for (const order_status of ['shipped', 'delivered', 'unpaid', 'cancelled', 'refunded']) {
    assert.equal(orderAttention({ ...order, order_status }, 60).length, 0)
  }
  assert.equal(quantity(1, 'copy', 'copies'), '1 copy')
  assert.equal(quantity(3, 'copy', 'copies'), '3 copies')
})

function harness({ authorized = true, missing = [], error = null, printed = false } = {}) {
  const calls = []
  const data = {
    orders: [
      {
        order_id: 'order',
        order_status: 'paid',
        created_at: '2026-12-14T00:00:00Z',
        book_release_counts: {
          books: 2,
          physical: 2,
          published: 2,
          printed: printed ? 1 : 0,
          missing_jobs: 0,
        },
      },
    ],
    cart_items: ['supreme', 'basic'].map((edition, i) => ({
      order_id: 'order',
      cart_item_id: 'line' + i,
      creation_id: 'creation' + i,
      final_job_id: 'job' + i,
      product_type: 'physical',
      package_type: edition,
      fulfillment_package: edition,
      quantity: i + 1,
      book_upgrades: [],
    })),
    final_jobs: [
      {
        job_id: 'job0',
        order_id: 'order',
        cart_item_id: 'line0',
        creation_id: 'creation0',
        final_job_id: 'review',
        proof_revision: 1,
        print_status: printed ? 'released' : 'pending',
        prints: [],
      },
    ],
    order_line_voice: missing,
  }
  const supabaseAdmin = {
    from(table) {
      assert.ok(table in data)
      const query = {
        data: data[table],
        count: data[table].length,
        error: table === 'order_line_voice' ? error : null,
      }
      for (const key of ['select', 'order', 'in', 'or', 'range', 'eq', 'is'])
        query[key] = (...args) => {
          calls.push([table, key, ...args])
          return query
        }
      return query
    },
  }
  const route = loadUi(
    'app/api/admin/orders/route.ts',
    {
      '@/lib/adminAuth': { requireAdminCustomer: async () => authorized },
      '@/lib/http-response': { noStoreJson: (data, init) => Response.json(data, init) },
      '@/lib/supabaseAdmin': { supabaseAdmin },
      '@/lib/book-catalog': { templateStorageUrl: () => null },
      '@/lib/package-pricing': { purchasedLineEdition: (_, edition) => edition },
      '@/lib/order-upgrade-payment': { paidUpgrade: () => null },
      '@/lib/purchase-configuration': { normalizePurchasePackageType: () => null },
      '@/lib/personalized-book-title': {
        bookPersonalisationLabel: () => null,
        resolveFinalJobDisplayTitle: () => 'Title',
      },
      '@/lib/shipping-address': { normalizeShippingAddress: () => null },
      '@/lib/validators': { isUuid: () => true },
    },
    { URL },
  )
  return { calls, get: () => route.GET(new Request('http://localhost/api/admin/orders?pageSize=20')) }
}

test('Admin Orders reads only unbound line IDs, preserves line vs copy counts and omits recording data', async () => {
  const missing = ['line0', 'line1'].map((cart_item_id) => ({ order_id: 'order', cart_item_id }))
  const h = harness({ missing })
  const {
    orders: [order],
  } = await (await h.get()).json()
  assert.equal(order.books.length, 2)
  assert.equal(order.production_progress.itemCount, 3)
  assert.equal(order.production_progress.pdfTotalCount, 2)
  assert.deepEqual(
    order.books.map((b) => b.voiceNeeded),
    [true, false],
  )
  assert.deepEqual([...orderAttention(order, 1)], ['voice'])
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls.filter(([table]) => table === 'order_line_voice'))), [
    ['order_line_voice', 'select', 'order_id,cart_item_id'],
    ['order_line_voice', 'in', 'order_id', ['order']],
    ['order_line_voice', 'is', 'voice_asset_id', null],
  ])
  for (const testCase of [
    { missing, printed: true },
    { missing: [{ order_id: 'other', cart_item_id: 'line0' }] },
    {},
  ]) {
    const data = await (await harness(testCase).get()).json()
    assert.equal(
      data.orders[0].books.some((book) => book.voiceNeeded),
      false,
    )
  }
})

test('A failed optional voice lookup keeps the order visible without exposing upstream details', async () => {
  const result = await harness({ error: { message: 'internal failure' } }).get()
  const data = await result.json()
  assert.equal(result.status, 200)
  assert.equal(data.voiceUnavailable, true)
  assert.equal(data.orders.length, 1)
  assert.doesNotMatch(JSON.stringify(data), /internal failure/)
  const guest = harness({ authorized: false })
  assert.equal((await guest.get()).status, 403)
  assert.equal(guest.calls.length, 0)
})
