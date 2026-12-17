import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

const actor = randomUUID(),
  id = randomUUID(),
  other = randomUUID()
const key = '3'.repeat(32)
function harness(route, { admin = true, result = [], status = 200 } = {}) {
  const calls = []
  const client = createClient('https://local.invalid', 'fixture', {
    global: {
      fetch: async (input, opts) => {
        calls.push({
          url: new URL(input),
          method: opts.method,
          headers: new Headers(opts.headers),
          payload: opts.body ? JSON.parse(opts.body) : null,
        })
        return Response.json(
          typeof result === 'function'
            ? result(new URL(input))
            : new URL(input).pathname.endsWith('/cart_items')
              ? []
              : result,
          {
            status,
            headers: { 'content-range': '*/0' },
          },
        )
      },
    },
  })
  const api = loadUi(
    'app/api/admin/' + route + '/route.ts',
    {
      '@/lib/adminAuth': { requireAdminCustomer: async () => (admin ? { customer_id: actor } : null) },
      '@/lib/http-response': { noStoreJson: (data, init) => Response.json(data, init) },
      '@/lib/supabaseAdmin': { supabaseAdmin: client },
      '@/lib/book-catalog': { templateStorageUrl: () => null },
      '@/lib/order-upgrade-payment': { paidUpgrade: () => null },
      '@/lib/purchase-configuration': { normalizePurchasePackageType: () => null },
      '@/lib/personalized-book-title': {
        bookPersonalisationLabel: () => null,
        resolveFinalJobDisplayTitle: () => '',
      },
      '@/lib/shipping-address': { normalizeShippingAddress: () => null },
    },
    { URL },
  )
  return {
    calls,
    linked: () =>
      api.GET(new Request('https://local.invalid/'), { params: Promise.resolve({ finalJobId: id }) }),
    get: (q) => api.GET(new Request('https://local.invalid/?' + q)),
    post: (body, type = 'application/json') =>
      api.POST(
        new Request('https://local.invalid/', {
          method: 'POST',
          headers: { 'content-type': type },
          body: JSON.stringify(body),
        }),
      ),
  }
}

test('Only administrators may preview or apply an explicit archive/restore selection', async () => {
  const valid = { ids: [id, other], action: 'archive', confirmation: null }
  const denied = harness('orders/archive', { admin: false })
  assert.equal((await denied.post(valid)).status, 403)
  assert.equal(denied.calls.length, 0)
  const { post, calls } = harness('orders/archive', { result: { confirmation: key, applied: false } })
  for (const invalid of [
    { ids: [] },
    { ids: [id, id.toUpperCase()] },
    { ids: [null] },
    { action: 'delete' },
    { confirmation: 'bad' },
    { confirmation: undefined },
  ]) {
    assert.equal((await post({ ...valid, ...invalid })).status, 400)
  }
  assert.equal((await post(valid, 'text/plain')).status, 415)
  assert.equal(calls.length, 0)
  assert.equal((await post({ ...valid, actor: other })).status, 200)
  assert.equal(calls[0].url.pathname, '/rest/v1/rpc/admin_set_order_archive')
  assert.deepEqual(calls[0].payload, {
    p_actor: actor,
    p_restore: false,
    p_ids: valid.ids,
    p_confirmation: null,
  })
  const restore = harness('orders/archive', { result: { applied: true, confirmation: key } })
  assert.equal((await restore.post({ ...valid, action: 'restore', confirmation: key })).status, 200)
  assert.deepEqual(restore.calls[0].payload, {
    p_actor: actor,
    p_restore: true,
    p_ids: valid.ids,
    p_confirmation: key,
  })
  const stale = harness('orders/archive', { result: { conflict: true } })
  assert.equal((await stale.post({ ...valid, confirmation: key })).status, 409)
  const failure = harness('orders/archive', { result: { message: 'internal detail' }, status: 400 })
  const res = await failure.post(valid)
  assert.equal(res.status, 500)
  assert.doesNotMatch(await res.text(), /internal detail/)
})

test('Orders exclude markers before exact count and range, Archived includes any status', async () => {
  for (const view of [
    'active',
    'preview_ready',
    'pdf_ready',
    'delivered',
    'unpaid',
    'cancelled',
    'refunded',
    'archived',
  ]) {
    const { calls, get } = harness('orders')
    assert.equal((await get('view=' + view + '&page=2&pageSize=20&search=demo')).status, 200)
    const { url, headers } = calls[0],
      params = url.searchParams
    assert.match(headers.get('prefer'), /count=exact/)
    assert.equal(params.get('offset'), '20')
    assert.match(params.get('select'), /search_customer/)
    if (view === 'archived') {
      assert.match(params.get('select'), /archive:admin_order_archives!inner\(order_id\)/)
      assert.equal(params.has('order_status'), false)
      assert.equal(params.has('archive'), false)
    } else {
      assert.equal(params.get('archive'), 'is.null')
      assert.ok(params.has('order_status'))
    }
  }
})

test('A focused archived order opens in Archived with its live status', async () => {
  const { get } = harness('orders', {
    result: [
      {
        order_id: id,
        order_status: 'delivered',
        book_release_counts: { books: 0, physical: 0, published: 0, printed: 0, missing_jobs: 0 },
        archive: { order_id: id },
      },
    ],
  })
  const page = await (await get('orderId=' + id)).json()
  assert.equal(page.view, 'archived')
  assert.equal(page.orders[0].order_status, 'delivered')
})

test('Final queue count, paging and focused lookup all use the same visibility source', async () => {
  const { get, calls } = harness('final-jobs')
  const res = await get('stage=completed&page=2&jobId=' + id)
  assert.equal(res.status, 200)
  assert.equal(calls.length, 2)
  for (const { url, method } of calls) {
    assert.equal(url.pathname, '/rest/v1/admin_archive_review_queue')
    assert.equal(method, 'GET')
    assert.match(url.searchParams.get('select'), /purchased_line:cart_items!final_jobs_cart_item_id_fkey/)
  }
  assert.match(calls[0].headers.get('prefer'), /count=exact/)
  assert.equal(calls[0].url.searchParams.get('offset'), '40')
  assert.equal(calls[1].url.searchParams.get('final_job_id'), 'eq.' + id)
  assert.deepEqual((await res.json()).finalJobs, [])
})

test('Voice and search use a relation that supports both embedded alias filters', async () => {
  const { get, calls } = harness('final-jobs')
  const response = await get('edition=supreme&search=demo&page=2')
  assert.equal(response.status, 200)
  const { url, headers } = calls[0]
  assert.equal(url.pathname, '/rest/v1/admin_archive_review_queue')
  assert.match(headers.get('prefer'), /count=exact/)
  assert.equal(url.searchParams.get('offset'), '40')
  assert.equal(url.searchParams.get('edition_line.status'), 'eq.ordered')
  assert.ok(url.searchParams.getAll('or').includes('(upgrade_id.not.is.null,edition_line.not.is.null)'))
  assert.ok(url.searchParams.getAll('or').some(filter => filter.includes('search_creation.not.is.null')))
  assert.match(url.searchParams.get('search_creation.or'), /search_template.not.is.null/)
})

test('Linked orders for a shared job hide archived purchases without altering the production links', async () => {
  const { calls, linked } = harness('final-jobs/[finalJobId]/linked-orders', {
    result: (url) => {
      if (url.pathname.endsWith('/final_jobs')) return [{ job_id: other }]
      if (url.pathname.endsWith('/cart_items')) return [{ order_id: id }]
      return []
    },
  })
  assert.equal((await linked()).status, 200)
  assert.equal(calls[1].url.searchParams.get('final_job_id'), 'eq.' + other)
  assert.equal(calls[2].url.searchParams.get('archive'), 'is.null')
  assert.match(calls[2].url.searchParams.get('select'), /archive:admin_order_archives/)
})
