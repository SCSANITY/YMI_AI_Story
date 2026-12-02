import assert from 'node:assert/strict'
import test from 'node:test'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

const local = { BOOK_SONG_TEST_CHECKOUT:'1', STRIPE_SECRET_KEY:'sk_test_fixture', NEXT_PUBLIC_SUPABASE_URL:'http://localhost:54321' }
const mode = env => loadUi('src/lib/christmas-gift-mode.ts', {}, {URL,process:{env}}).giftCheckoutMode()

test('guest and member use the same checked code for the entire USD gift order',async () => {
  let enabled=true
  const {quoteGiftSelection}=loadUi('src/lib/gift-acceptance-voucher.ts',{
    '@/lib/supabaseAdmin':{supabaseAdmin:{rpc:async(name,args)=>({data:enabled && name==='book_song_code_available' && args.p_code==='EXAMPLE'})}},
    '@/lib/christmas-gift-quote-server':{GiftCheckoutError:class extends Error{},calculateGiftQuote:async input=>input},
  })
  for(const input of [{shippingMode:'digital',total:2499},{shippingMode:'collect',total:7699},
    {shippingMode:'prepaid',methods:[{code:'standard',shippingDueNow:300,total:7999},{code:'speedy',shippingDueNow:800,total:8499}]}]){
    const selection={currency:'USD',quantity:3,...input}
    assert.deepEqual({...((await quoteGiftSelection(selection)).quote)},selection)
    const {quote,code}=await quoteGiftSelection({...selection,discountCode:' example '})
    assert.equal(code,'EXAMPLE')
    assert.equal(quote.voucher,'gift-order-usd-one')
    for(const option of quote.methods ?? [quote]) assert.equal(option.total,100)
    assert.equal(quote.quantity,3)
    await assert.rejects(quoteGiftSelection({...selection,discountCode:'wrong'}),/voucher_unavailable/)
    await assert.rejects(quoteGiftSelection({...selection,useAcceptanceVoucher:true}),/voucher_unavailable/)
    await assert.rejects(quoteGiftSelection({...selection,discountCode:'example',currency:'HKD'}),/voucher_unavailable/)
  }
  enabled=false
  await assert.rejects(quoteGiftSelection({currency:'USD',discountCode:'example'}),/voucher_unavailable/)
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

test('old gift tabs reproduce their stored RPC quote on replay; current tabs omit age and song language', async () => {
  const id = 'da04215e-cdb5-40c3-8323-b1702078f3c8'
  const origin = 'https://example.invalid'
  const calls = []
  const { POST } = loadUi('app/api/christmas-gift/checkout/route.ts', {
    '@/lib/christmas-gift-mode': { giftCheckoutMode: () => 'test' },
    '@/lib/checkout-owner': { resolveCheckoutOwner: async () => ({ownerType:'anon',anonSessionId:id}) },
    '@/lib/christmas-gift-session': { startGiftSession: async () => ({orderId:id}) },
    '@/lib/shipping-address': {}, '@/lib/validators': { isUuid: value => value === id },
    '@/lib/gift-acceptance-voucher': { quoteGiftSelection: async s => ({
      quote:{bookLanguage:s.bookLanguage ?? 'en',total:100,quantity:1},code:s.discountCode,
    }) },
    '@/lib/christmas-gift-quote-server': {selectedGiftQuote: q => q},
    '@/lib/supabaseAdmin': {supabaseAdmin:{rpc:async (name,args) => { calls.push({name,args});return {data:id} }}},
  }, {URL})
  for (const code of [undefined,'FIXTURE']) {
    for (const legacy of [true,false]) {
      const selection = {edition:'PDF',story:'Christmasboy_story',discountCode:code}
      if (!legacy) selection.bookLanguage = 'de'
      const body = {selection,attemptId:id,faceAssetId:id,consentVersion:'gift-photo-v1',child:'Robin',
        age:0,songStyle:'Festive pop',songIdeas:'Snow',email:'fixture@example.invalid',expectedTotalMinor:100}
      const result = await POST(new Request(origin+'/checkout',{method:'POST',headers:{origin},body:JSON.stringify(body)}))
      assert.equal(result.status,200)
      const {name,args} = calls.at(-1)
      assert.equal(name,code ? 'submit_book_song_order' : 'start_book_song_order')
      assert.equal(args.p_age,legacy ? 0 : null)
      assert.deepEqual({...args.p_quote},{bookLanguage:legacy ? 'en' : 'de',total:100,quantity:1,
        ...(legacy ? {songLanguage:'en'} : {}),...(code ? {_code:code} : {})})
    }
  }
})
