import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

test('paid gift order detail serves downloads without requiring voice or dedication records', async () => {
  const order = { order_id:randomUUID(), order_status:'paid', gift_checkout:true }
  let materialReads=0
  const route=loadUi('app/api/orders/[orderId]/route.ts',{
    'server-only':{},'next/server':{NextResponse:Response},'@/lib/supabaseAdmin':{},'@/lib/discounts':{},'@/lib/stripe':{},
    '@/lib/checkout-owner':{parseOrderReference:()=>({column:'order_id',value:order.order_id}),
      resolveCheckoutOwner:async()=>({ownerType:'customer'}),getRequestAnonSessionId:()=>null,requireCheckoutOrderReadAccess:async()=>{}},
    '@/lib/customer-orders-server':{CustomerOrderReadError:class extends Error {},loadCustomerOrders:async()=>({orders:[order]})},
    '@/lib/order-materials-server':{loadTrustedOrderMaterials:async()=>{materialReads++; return { items:[] }}},
  },{URL,process:{env:{}}})
  const read=async()=> (await route.GET(new Request('https://example.invalid/api/orders/'+order.order_id),
    {params:Promise.resolve({orderId:order.order_id})})).json()
  const gift=(await read()).order
  assert.equal(gift.materials,null)
  assert.equal(gift.hasBookMaterials,false)
  assert.equal(materialReads,0)
  order.gift_checkout=false
  assert.deepEqual((await read()).order.materials,{items:[]})
  assert.equal(materialReads,1)
})

function database(tables) {
  return {
    from(name) {
      const filters = []
      const rows = () => tables[name].filter((row) => filters.every(([key, value]) => row[key] === value))
      const query = {
        select() {
          return query
        },
        order() {
          return query
        },
        eq(key, value) {
          filters.push([key, value])
          return query
        },
        maybeSingle: async () => ({ data: rows()[0] ?? null }),
        then(ok, fail) {
          return Promise.resolve({ data: rows() }).then(ok, fail)
        },
      }
      return query
    },
  }
}

test('order detail signs the current joint proof only for its purchased order line', async () => {
  const path = 'orders/order/final/books/final/song/1/' + randomUUID() + '.mp3'
  const line = {
    cart_item_id: 'line',
    creation_id: 'creation',
    final_job_id: 'worker',
    status: 'ordered',
    product_type: 'physical',
    package_type: 'softcover',
    quantity: 2,
    price_at_purchase: 20,
    creations: { customize_snapshot: { source: 'christmas-gift' }, templates: { name: 'Christmas story' } },
  }
  const asset = {
    orderId: 'order',
    cartItemId: 'line',
    creationId: 'creation',
    finalJobId: 'final',
    pdfPath: 'published.pdf',
  }
  const proof = { final_job_id: 'final', pdf_path: 'published.pdf', output_assets: { gift_song_path: path } }
  const db = database({
    orders: [{ order_id: 'order', order_status: 'paid', checkout_currency: 'HKD', cart_items: [line],
      shipping_rate_snapshot:{bookLanguage:'en',songLanguage:'en',currency:'HKD',quantity:2,unit:19900,shippingDueNow:0,total:39800} }],
    final_proof_releases: [proof],
  })
  const requests = []
  const server = loadUi(
    'src/lib/customer-orders-server.ts',
    {
      'server-only': {},
      '@/lib/supabaseAdmin': { supabaseAdmin: db },
      '@/lib/order-shipping-server': {},
      '@/lib/order-covers': {
        createGeneratedPreviewCoverMap: async () => new Map(),
        getGeneratedPreviewCover: () => ({ url: null }),
      },
      '@/lib/purchase-state': { loadReleasedFinalPdfAssetsByJobId: async () => new Map([['worker', asset]]) },
      '@/lib/storage-signing': {
        createSignedStorageUrlMap: async (rows) => {
          requests.push(...rows)
          return new Map(rows.map((r) => [r.key, 'signed/' + r.path]))
        },
      },
    },
    { process: { env: {} } },
  )
  const read = async () =>
    (await server.loadCustomerOrders({ reference: { column: 'order_id', value: 'order' } })).orders[0]
      .items[0]
  assert.equal((await read()).final_song_url, 'signed/' + path)
  const giftOrder = (await server.loadCustomerOrders({ reference: { column: 'order_id', value: 'order' } })).orders[0]
  assert.equal(giftOrder.display_total,398)
  assert.equal(giftOrder.items[0].display_unit_price,199)
  assert.equal(server.toCustomerOrderSummary(giftOrder).gift_checkout,true)
  assert.equal(requests.find((q) => q.path === path).bucket, 'raw-private')
  proof.output_assets.gift_song_path = path.replace('books/final', 'books/another')
  assert.equal((await read()).final_song_url, null)
  proof.output_assets.gift_song_path = path
  asset.orderId = 'another-order'
  assert.equal((await read()).final_song_url, null)
})

test('Admin selects only a verified private gift song at the active revision', async () => {
  const job = randomUUID(),
    order = randomUUID(),
    line = randomUUID()
  const db = database({
    final_jobs: [
      {
        final_job_id: job,
        cart_item_id: line,
        order_id: order,
        proof_revision: 1,
        creations: { customize_snapshot: { source: 'christmas-gift' } },
      },
    ],
    book_song_purchases: [
      {
        cart_item_id: line,
        order_id: order,
        song_language: 'en',
        song_style: 'Festive pop',
        song_ideas: 'Snow',
      },
    ],
    book_song_candidates: [],
  })
  let actor = null,
    stored = false
  const registrations = []
  db.storage = {
    from(bucket) {
      assert.equal(bucket, 'raw-private')
      return {
        createSignedUploadUrl: async (path, opts) => {
          assert.equal(opts.upsert, false)
          return { data: { token: 'fixture' } }
        },
        info: async () => ({ data: stored ? { size: 8, contentType: 'audio/mpeg' } : null }),
      }
    },
  }
  db.rpc = async (name, params) => {
    registrations.push({ name, params })
    return {}
  }
  const route = loadUi('app/api/admin/final-jobs/[finalJobId]/song/route.ts', {
    'node:crypto': { randomUUID },
    '@/lib/adminAuth': { requireAdminCustomer: async () => actor },
    '@/lib/http-response': { noStoreJson: (d, i) => Response.json(d, i) },
    '@/lib/supabaseAdmin': { supabaseAdmin: db },
  })
  const ctx = { params: Promise.resolve({ finalJobId: job }) }
  const post = (body) => route.POST({ json: async () => ({ revision: 1, previous: null, ...body }) }, ctx)
  assert.equal((await post({ action: 'upload' })).status, 403)
  actor = { customer_id: randomUUID() }
  assert.equal((await (await route.GET(null, ctx)).json()).brief.song_style, 'Festive pop')
  const { path } = await (await post({ action: 'upload' })).json()
  assert.equal((await post({ action: 'select', path })).status, 409)
  stored = true
  assert.equal((await post({ action: 'select', path: path.replace(job, randomUUID()) })).status, 400)
  assert.equal((await post({ action: 'select', path, revision: 2 })).status, 409)
  assert.equal((await post({ action: 'select', path })).status, 200)
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].params.p_actor, actor.customer_id)
})
