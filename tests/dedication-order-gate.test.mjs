import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const routeSource = readFileSync(new URL('../app/api/orders/start/route.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(routeSource, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText
const creationId = '20000000-0000-4000-8000-000000000001'

function handler(choice, { allowWrites = true } = {}) {
  let writes = 0
  const written = []
  const dependencies = {
    'next/server': { NextResponse: { json: Response.json }, after: () => undefined },
    '@/lib/supabaseAdmin': { supabaseAdmin: {
      async rpc(name, params) {
        assert.equal(name,'start_preview_order')
        const order=await this.from('orders').insert({email:params.p_email}).select().single()
        const line=await this.from('cart_items').insert({order_id:order.data.order_id,creation_id:params.p_creation_id}).select().single()
        return {data:{orderId:order.data.order_id,cartItemId:line.data.cart_item_id}}
      },
      from(table) {
      if (!allowWrites) { writes++; throw new Error('Unexpected order write') }
      if (!['orders', 'cart_items'].includes(table)) throw new Error(`Unexpected table ${table}`)
      return { insert(value) {
        writes++
        written.push({ table, value })
        return { select() { return { single: async () => ({
          data: table === 'orders' ? { order_id: 'order-1' } : { cart_item_id: 'cart-item-1' }, error: null,
        }) } } }
      } }
    } } },
    '@/lib/checkout-owner': {
      resolveCheckoutOwner: async () => ({ ownerType: 'customer', customerId: 'synthetic-owner' }),
      ownerFilter: () => ({ owner_type: 'customer', column: 'customer_id', value: 'synthetic-owner' }),
      checkoutOwnerErrorResponse: () => null,
    },
    '@/lib/package-pricing-store': {
      loadAuthoritativeCreationPackagePrice: async () => ({ productType: 'physical', packageType: 'basic', packagePriceVersion: 1, priceAtPurchase: 30 }),
      packagePricingStoreErrorResponse: () => null,
    },
    '@/lib/cart-quantity': { parseCartItemQuantity: () => 1 },
    '@/lib/unpaid-reminder-server': { registerUnpaidReminder: async () => null },
    '@/lib/dedication-server': { loadOwnedDedicationChoices: async () => Array.isArray(choice) ? choice : [choice] },
  }
  const loaded = { exports: {} }
  vm.runInNewContext(js, {
    module: loaded, exports: loaded.exports, Response, console, process: { env: {} },
    require(name) { if (Object.hasOwn(dependencies, name)) return dependencies[name]; throw new Error(`Unmocked ${name}`) },
  }, { filename: 'app/api/orders/start/route.ts' })
  return { POST: loaded.exports.POST, writes: () => writes, written }
}

const request = (acknowledgement, items = [{ creationId, quantity: 1, dedicationAcknowledgement: acknowledgement }]) => new Request('http://localhost/api/orders/start', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ items }),
})

test('missing dedication does not block an unpaid order', async () => {
  const { POST, writes } = handler({ creationId, decision: 'undecided', revision: null, previouslyPurchased: false })
  const response = await POST(request(null))
  assert.equal(response.status, 200)
  assert.equal(writes(), 2)
})

test('repeat purchase does not require dedication acknowledgements', async () => {
  for (const ack of [null, { decision: 'confirmed', revision: 2 }, { decision: 'skipped', revision: 3 }]) {
    const { POST, writes } = handler({ creationId, decision: 'confirmed', revision: 3, previouslyPurchased: true })
    const response = await POST(request(ack))
    assert.equal(response.status, 200)
    assert.equal(writes(), 2)
  }
})

test('confirmed and No Thanks choices can start an unpaid order', async () => {
  for (const decision of ['confirmed', 'skipped']) {
    const { POST, writes, written } = handler(
      { creationId, decision, revision: 3, previouslyPurchased: false }, { allowWrites: true }
    )
    const response = await POST(request(null))
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.equal(result.orderId, 'order-1')
    assert.deepEqual(result.cartItemIds, ['cart-item-1'])
    assert.equal(writes(), 2)
    assert.deepEqual(written.map(entry => entry.table), ['orders', 'cart_items'])
  }
})

test('repeat purchase with an exact acknowledgement can start an unpaid order', async () => {
  const { POST, writes } = handler(
    { creationId, decision: 'confirmed', revision: 3, previouslyPurchased: true }, { allowWrites: true }
  )
  const response = await POST(request({ decision: 'confirmed', revision: 3 }))
  assert.equal(response.status, 200)
  assert.equal(writes(), 2)
})

test('optional missing dedications do not block a multi-book order', async () => {
  const secondId = '20000000-0000-4000-8000-000000000002'
  const { POST, writes } = handler([
    { creationId, decision: 'confirmed', revision: 1, previouslyPurchased: false },
    { creationId: secondId, decision: 'undecided', revision: null, previouslyPurchased: false },
  ])
  const response = await POST(request(null, [
    { creationId, quantity: 1 }, { creationId: secondId, quantity: 1 },
  ]))
  assert.equal(response.status, 200)
  assert.equal(writes(), 3)
})
