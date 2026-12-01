import assert from 'node:assert/strict'
import test from 'node:test'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

const local = { BOOK_SONG_TEST_CHECKOUT:'1', STRIPE_SECRET_KEY:'sk_test_fixture', NEXT_PUBLIC_SUPABASE_URL:'http://localhost:54321' }
const mode = env => loadUi('src/lib/christmas-gift-mode.ts', {}, {URL,process:{env}}).giftCheckoutMode()

function voucherHarness(admin, enabled) {
  const query = {
    select() { return this },
    eq(column, value) { assert.equal(column,'singleton'); assert.equal(value,true); return this },
    async single() { return {data:{enabled}} },
  }
  return loadUi('src/lib/gift-acceptance-voucher.ts', {
    '@/lib/adminAuth':{requireAdminCustomer:async () => admin},
    '@/lib/supabaseAdmin':{supabaseAdmin:{from(table) {
      assert.ok(admin)
      assert.equal(table,'book_song_admin_voucher')
      return query
    }}},
    '@/lib/christmas-gift-quote-server':{ GiftCheckoutError:class extends Error {} },
  })
}

test('the acceptance offer uses current Admin authority and the global switch', async () => {
  for (const [admin, enabled, expected] of [[null,true,false],[{role:'admin'},false,false],[{role:'admin'},true,true]]) {
    assert.equal(await voucherHarness(admin,enabled).acceptanceOffer(), expected)
  }
})
test('the acceptance discount applies to exactly one HKD PDF at its expected list price', () => {
  const { acceptanceQuote } = voucherHarness(null, null)
  const pdf = { currency:'HKD', quantity:1, unit:7500, subtotal:7500, total:7500, shippingMode:'digital' }
  const discounted = acceptanceQuote(pdf)
  assert.deepEqual([discounted.listUnit, discounted.unit, discounted.subtotal, discounted.total], [7500,500,500,500])
  for (const change of [{currency:'CNY'}, {quantity:2}, {shippingMode:'collect'}, {shippingMode:'prepaid'}, {unit:7400}]) {
    assert.throws(() => acceptanceQuote({...pdf,...change}), /voucher_unavailable/)
  }
})

test('real payments require production and a live key; local test checkout requires loopback storage', () => {
  for (const prefix of ['rk','sk']) assert.equal(mode({VERCEL_ENV:'production',STRIPE_SECRET_KEY:prefix+'_live_fixture'}),'live')
  assert.equal(mode(local),'test')
  for (const env of [{...local,VERCEL_ENV:'production'}, {...local,SUPABASE_URL:'https://example.invalid'},
    {...local,STRIPE_SECRET_KEY:'sk_live_fixture',VERCEL_ENV:'preview'}, {...local,BOOK_SONG_TEST_CHECKOUT:''}, {}]) assert.equal(mode(env),null)
})

for (const checkoutMode of ['test','live']) test(checkoutMode+' checkout creates, resumes and checks the exact frozen session', async () => {
  const row={order_status:'unpaid',checkout_session_id:null,email:'example@example.invalid',
    book_song_purchases:[{quote:{quantity:2,unit:19900,total:39800,shippingDueNow:0,currency:'HKD',shippingMode:'collect'}}]}
  let session,creates=0
  const sessions={
    create:async params=>{
      creates++
      assert.equal(params.payment_method_types, undefined, 'uses the same dynamic payment methods as storefront Checkout')
      assert.equal(params.line_items.length,1)
      assert.equal(params.line_items[0].quantity,2)
      assert.equal(params.line_items[0].price_data.unit_amount,19900)
      session={id:'cs_fixture',status:'open',payment_status:'unpaid',currency:'hkd',amount_total:39800,url:'https://example.invalid/payment',
        livemode:checkoutMode==='live',metadata:params.metadata,client_reference_id:params.client_reference_id}
      return session
    },
    retrieve:async()=>session,
  }
  const db={from(){let changes
    const query={select(){return query},eq(){return query},is(){return query},update(v){changes=v;return query},
      single:async()=>({data:row}),maybeSingle:async()=>{Object.assign(row,changes);return {data:{order_id:'order'}}}}
    return query
  }}
  const {startGiftSession}=loadUi('src/lib/christmas-gift-session.ts',{
    '@/lib/supabaseAdmin':{supabaseAdmin:db},'@/lib/stripe':{getStripeServer:()=>({checkout:{sessions}})},
    '@/lib/christmas-gift-mode':{giftCheckoutMode:()=>checkoutMode},
    '@/lib/checkout-session-lock':{createOrderCheckoutFingerprint:async()=>'fingerprint',requireMatchingCheckoutSession:async()=>{}},
    '@/lib/christmas-gift-quote-server':{GiftCheckoutError:class extends Error{}},
  })
  const start=()=>startGiftSession('order',true,'https://example.invalid')
  const first=await start()
  assert.deepEqual(await start(),first)
  session.metadata.order_id='different'
  await assert.rejects(start(),/mismatch/)
  session.metadata.order_id='order'
  session.livemode=!session.livemode
  await assert.rejects(start(),/mismatch/)
  assert.equal(creates,1)
})
