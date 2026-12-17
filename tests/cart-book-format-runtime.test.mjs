import test from 'node:test'
import {createClient} from '@supabase/supabase-js'
import {loadUi} from './helpers/preview-uiux-harness.mjs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {shippingHarness} from './helpers/shipping-discount-harness.mjs'

const id=randomUUID(), preview=randomUUID(), item=randomUUID()
function harness() {
  const h=shippingHarness({pdfOffers:'fixture-story@17'})
  const owner='test-customer'
  const creation={creation_id:id,preview_job_id:preview,template_id:'fixture-story',
    customer_id:owner,owner_type:'customer',customize_snapshot:{bookType:'basic'}}
  h.tables.creations.push(creation)
  h.tables.template_package_prices.push(...['basic','supreme','digital'].map(package_type=>({
    package_type,template_id:'fixture-story',row_version:17,list_price_usd:89,sale_price_usd:19,
  })))
  const line={cart_item_id:item,creation_id:id,owner_type:'customer',customer_id:owner,package_type:'basic',status:'cart',quantity:2}
  h.tables.cart_items.push(line)
  const lock={purchaseState:'unpurchased',hasCartAttachment:true}
  h.mocks['@/lib/purchase-state'].loadCreationPhotoLockState=async()=>lock
  h.mocks['@/lib/purchase-state'].loadCartFormatLockState=async()=>lock
  const calls=[]
  const state={session:null,closed:0,payment:'unpaid'}
  h.mocks['@/lib/supabaseAdmin'].supabaseAdmin.rpc=async(name,args)=>{
    assert.equal(name,'switch_cart_book_format')
    calls.push(args)
    if(state.session&&!args.p_expired_session)return {data:{state:'session',sessionId:state.session,orderId:'order'}}
    if(state.session!==args.p_expired_session)return {data:{state:'conflict'}}
    line.package_type=creation.customize_snapshot.bookType=args.p_format
    return {data:{state:'saved',cartItemId:item}}
  }
  const sessions=h.mocks['@/lib/stripe'].getStripeServer().checkout.sessions
  sessions.retrieve=async id=>({id,metadata:{order_id:'order'},status:'open',payment_status:state.payment})
  sessions.expire=async id=>{state.closed++;return {id,status:'expired',payment_status:'unpaid'}}
  const patch=h.load('app/api/creations/[creationId]/purchase-configuration/route.ts').PATCH
  const request=(body,method='PATCH')=>new Request('https://example.test',{method,body:JSON.stringify(body)})
  const change=(extra={})=>patch(request({package_type:'digital',expected_package_type:'basic',expected_price_version:17,
    expected_preview_job_id:preview,cart_item_id:item,priceAtPurchase:0.01,...extra}),{params:{creationId:id}})
  return {h,lock,calls,change,state,line,creation,request,sessions}
}

test('format PATCH reads the direct order FK before saving, even with other order relationships',async()=>{
  const {h,change,calls}=harness()
  let status='ambiguous', reads=0
  const client=createClient('https://example.test','fixture',{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global:{fetch:async input=>{
      const url=new URL(input)
      reads++
      if(url.pathname!=='/rest/v1/cart_items' || url.searchParams.get('creation_id')!=='eq.'+id)
        throw new Error('Unexpected lock request')
      if(url.searchParams.get('select')!=='order_id,orders!orders_checkout_id_fkey(order_status)' || status==='ambiguous')
        return Response.json({code:'PGRST201',message:'Multiple relationships'},{status:300})
      return Response.json([{order_id:'order',orders:{order_status:status}}])
    }},
  })
  h.mocks['@/lib/purchase-state'].loadCartFormatLockState=loadUi('src/lib/purchase-state.ts',{
    '@/lib/supabaseAdmin':{supabaseAdmin:client},'server-only':{},
  }).loadCartFormatLockState
  const failed=await change()
  assert.equal(failed.status,500)
  assert.equal((await failed.json()).code,'purchase_state_lookup_failed')
  status='paid'
  assert.equal((await change()).status,409)
  assert.equal(calls.length,0)
  status='unpaid'
  assert.equal((await change()).status,200)
  assert.equal(reads,3)
  assert.equal(calls.length,1)
  assert.equal(calls[0].p_item_id,item)
})

test('shared work and other database locks do not claim a payment problem',async()=>{
  for(const count of [2,1]){
    const {h,change,line,state,creation}=harness()
    const rows=Array.from({length:count},()=>({order_id:'o',orders:{order_status:'unpaid'}}))
    const db={from:()=>({select:()=>({eq:()=>({data:rows})})})}
    h.mocks['@/lib/purchase-state'].loadCartFormatLockState=loadUi('src/lib/purchase-state.ts',{
      '@/lib/supabaseAdmin':{supabaseAdmin:db},'server-only':{},
    }).loadCartFormatLockState
    h.mocks['@/lib/supabaseAdmin'].supabaseAdmin.rpc=async()=>({data:{state:'locked'}})
    const response=await change()
    const result=await response.json()
    assert.equal(response.status,409)
    assert.equal(result.code,count===2?'cart_format_shared':'cart_format_locked')
    assert.equal(result.error.includes('more than one item'),count===2)
    assert.doesNotMatch(result.error,/payment/i)
    assert.equal(result.confirmation,undefined)
    assert.equal(state.closed,0)
    assert.equal(line.quantity,2)
    assert.equal(line.package_type,'basic')
    assert.equal(creation.customize_snapshot.bookType,'basic')
  }
})

test('Preview without an item id also explains a shared creation',async()=>{
  const {h,change}=harness()
  const rows=[{order_id:null,status:'cart'},{order_id:null,status:'cart'}]
  const db={from:()=>({select:()=>({eq:()=>({data:rows})})})}
  h.mocks['@/lib/purchase-state'].loadCreationPhotoLockState=loadUi('src/lib/purchase-state.ts',{
    '@/lib/supabaseAdmin':{supabaseAdmin:db},'server-only':{},
  }).loadCreationPhotoLockState
  h.mocks['@/lib/supabaseAdmin'].supabaseAdmin.rpc=async()=>({data:{state:'locked'}})
  const response=await change({cart_item_id:undefined})
  assert.equal(response.status,409)
  assert.equal((await response.json()).code,'cart_format_shared')
})

test('owned switch ignores submitted money, quantity change and checkout keep the edition',async()=>{
  const {h,calls,change,request,line}=harness()
  const res=await change()
  assert.equal(res.status,200)
  assert.equal((await res.json()).cartItemId,item)
  assert.equal(calls[0].p_price,19)
  assert.equal(calls[0].p_owner_id,'test-customer')
  assert.equal(calls[0].p_item_id,item)
  const {POST:add,PATCH:quantity}=h.load('app/api/cart/route.ts')
  assert.equal((await add(request({creationId:id,quantity:1,expectedFormat:'basic'},'POST'))).status,409)
  assert.equal((await quantity(request({cartItemId:item,quantity:3,expectedFormat:'basic'}))).status,409)
  assert.equal(line.quantity,2)
  assert.equal((await quantity(request({cartItemId:item,quantity:3,expectedFormat:'digital'}))).status,200)
  assert.equal(line.quantity,3)
  assert.equal(line.package_type,'digital')
  assert.equal(line.price_at_purchase,19)
  const start=h.load('app/api/orders/start/route.ts').POST
  const order=format=>start(request({orderId:h.order.order_id,items:[{cartItemId:item,expectedFormat:format,quantity:3}]},'POST'))
  assert.equal((await order('basic')).status,409)
  assert.equal((await order('digital')).status,200)
  assert.equal(line.package_type,'digital')
  assert.equal(line.product_type,'ebook')
})
test('explicit Preview edit can target the unique cart attachment, implicit saves cannot change it',async()=>{
  const {calls,change,lock,creation}=harness()
  for(const extra of [{expected_package_type:undefined},{expected_package_type:'supreme'},{expected_price_version:2},{clear_voice:true},{expected_preview_job_id:randomUUID()}]){
    assert.equal((await change(extra)).status,409)
  }
  for(const purchaseState of ['purchased','refunded']){
    lock.purchaseState=purchaseState
    assert.equal((await change()).status,409)
  }
  lock.purchaseState='unpurchased'
  assert.equal(calls.length,0)
  assert.equal((await change({cart_item_id:undefined})).status,200)
  assert.equal(calls[0].p_item_id,null)
  assert.equal(creation.customize_snapshot.bookType,'digital')
})
test('payment challenge never exposes session, requires matching consent, expires before second RPC',async()=>{
  const {calls,change,state}=harness()
  state.session='synthetic-old'
  const r=await change()
  const body=await r.json()
  assert.equal(r.status,409)
  assert.equal(body.code,'cart_format_confirmation')
  assert.ok(!JSON.stringify(body).includes(state.session))
  state.session='synthetic-new'
  const retry=await (await change({confirmation:body.confirmation})).json()
  assert.notEqual(retry.confirmation,body.confirmation)
  assert.equal(state.closed,0)
  assert.equal((await change({confirmation:retry.confirmation})).status,200)
  assert.equal(state.closed,1)
  assert.equal(calls.at(-1).p_expired_session,state.session)
})
test('paid, unknown or unverifiable expiry never grants a format write',async()=>{
  const {calls,change,state,sessions}=harness()
  state.session='synthetic'
  const {confirmation}=await (await change()).json()
  state.payment='paid'
  const response=await change({confirmation})
  const refused=await response.json()
  assert.equal(refused.code,'cart_format_locked')
  assert.match(refused.error,/payment/i)
  assert.equal(response.status,409)
  assert.equal(state.closed,0)
  state.payment='unpaid'
  sessions.expire=async id=>({id,status:'open',payment_status:'unpaid'})
  assert.equal((await change({confirmation})).status,409)
  sessions.expire=async()=>{throw Error('uncertain')}
  assert.equal((await change({confirmation})).status,503)
  assert.ok(calls.every(x=>x.p_expired_session===null))
})
test('checkout rejects stale format even for the same quantity and total',()=>{
  const {h}=harness()
  const {checkExpectedBooks}=h.load('src/lib/checkout-quote-server.ts')
  const books=[{id:item,quantity:1,bookFormat:'basic'}]
  checkExpectedBooks([{id:item,quantity:1,format:'basic'}],books)
  for(const stale of [[],[{id:item,quantity:1,format:'supreme'}],[{id:item,quantity:2,format:'basic'}]]){
    assert.throws(()=>checkExpectedBooks(stale,books),e=>e.status===409)
  }
})

test('client never retries after cancel and never reuses consent for a replacement payment link', async()=>{
  for(const approve of [false,true]){
    const {h,change,state}=harness()
    const sent=[]
    state.session='first'
    h.mocks.fetch=async(url,init)=>{
      assert.equal(url,'/api/creations/'+id+'/purchase-configuration')
      sent.push(JSON.parse(init.body))
      return change(sent.at(-1))
    }
    const {savePurchaseConfiguration}=h.load('src/services/purchaseConfiguration.ts')
    let prompts=0
    await assert.rejects(savePurchaseConfiguration({
      creationId:id,expectedPreviewJobId:preview,packageType:'digital',
      change:{expected:'basic',cartItemId:item,version:17},
      confirmChange:async()=>{prompts++;state.session='replacement';return approve},
    }),e=>e.code===(approve?'cart_format_confirmation':'cart_format_cancelled'))
    assert.equal(prompts,1)
    assert.equal(sent.length,approve?2:1)
    assert.equal(sent[0].confirmation,undefined)
    assert.equal(sent[0].cart_item_id,item)
    assert.equal(sent[0].expected_package_type,'basic')
    assert.equal(sent[0].expected_price_version,17)
    if(approve) assert.ok(sent[1].confirmation)
    assert.equal(state.closed,0)
  }
})

test('stale checkout cannot get a quote or a new payment link after changing edition',async()=>{
  const h=shippingHarness()
  const row=h.tables.cart_items[0]
  for(const action of ['quote','session']){
    const res=await h.postCheckout(action,{...h.checkoutInput(),expectedBooks:[{id:row.cart_item_id,quantity:row.quantity,format:'basic'}]})
    assert.equal(res.status,409)
    assert.equal((await res.json()).code,'cart_format_conflict')
  }
  assert.equal(h.stripeSessions.size,0)
})

test('first direct checkout uses the atomic creation and order operation; losing tabs refresh',async()=>{
  const {h,request}=harness()
  const start=h.load('app/api/orders/start/route.ts').POST
  const checkout=()=>start(request({items:[{creationId:id,quantity:1,expectedFormat:'basic'}]},'POST'))
  const db=h.mocks['@/lib/supabaseAdmin'].supabaseAdmin
  let attempts=0
  db.rpc=async(name,p)=>{
    assert.equal(name,'start_preview_order')
    assert.equal(p.p_creation_id,id);assert.equal(p.p_package,'basic');assert.equal(p.p_price,19)
    return attempts++ ? {error:{code:'PT409'}} : {data:{orderId:'new-order',cartItemId:'one'}}
  }
  const first=await checkout()
  assert.equal(first.status,200)
  assert.deepEqual((await first.json()).cartItemIds,['one'])
  assert.equal((await checkout()).status,409)
  assert.equal(attempts,2)
})

test('resuming a checkout submits only selected rows and hydrates retained discounts',async()=>{
  const {h,line,request}=harness()
  Object.assign(line,{order_id:h.order.order_id,status:'ordered'})
  const db=h.mocks['@/lib/supabaseAdmin'].supabaseAdmin
  const reselect=[]
  db.rpc=async(name,p)=>{
    assert.equal(name,'reselect_unpaid_cart')
    reselect.push(p)
    return {data:reselect.length===1}
  }
  h.order.applied_product_discount_instrument_id='gift'
  h.tables.discount_instruments.push({instrument_id:'gift',instrument_type:'promo_code',code:'GIFT',discount_offers:{name:'Gift'}})
  const start=h.load('app/api/orders/start/route.ts').POST
  const submit=()=>start(request({selectionSource:'cart',items:[{cartItemId:item,quantity:2,expectedFormat:'basic'}]},'POST'))
  const r=await submit()
  assert.equal(r.status,200)
  const result=await r.json()
  assert.equal(result.discounts.productDiscountInstrumentId,'gift')
  assert.equal(reselect[0].p_order_id,h.order.order_id)
  assert.equal(reselect[0].p_lines.length,1)
  assert.equal(reselect[0].p_lines[0].id,item)
  assert.equal((await submit()).status,409)
})

test('legacy payment request cannot pay for two swapped books with identical total',async()=>{
  const h=shippingHarness({guest:true})
  const a=h.tables.cart_items[0]
  h.tables.cart_items.push({...a,cart_item_id:'two',creation_id:'other',package_type:'basic',price_at_purchase:29})
  const input=h.checkoutInput()
  const {quote}=await (await h.paymentQuote()).json()
  Object.assign(a,{package_type:'basic',price_at_purchase:29})
  Object.assign(h.tables.cart_items[1],{package_type:'supreme',price_at_purchase:39})
  assert.equal((await (await h.paymentQuote()).json()).quote.totalMinor,quote.totalMinor)
  for(const expectedBooks of [undefined,[],input.expectedBooks]){
    const res=await h.postCheckout('session',{...input,expectedBooks,expectedTotalMinor:quote.totalMinor})
    assert.equal(res.status,409)
    assert.equal((await res.json()).code,'cart_format_conflict')
  }
  assert.equal(h.stripeCalls.length,0)
})

test('returning a linked line to Cart from Preview keeps guest-compatible ordered state',async()=>{
  const {h,line,request}=harness()
  Object.assign(line,{status:'ordered',order_id:h.order.order_id})
  const patch=h.load('app/api/cart/route.ts').PATCH
  const r=await patch(request({cartItemId:item,quantity:2,status:'cart',expectedFormat:'basic'}))
  assert.equal(r.status,200)
  const write=h.calls.find(x=>x.table==='cart_items').patch
  assert.equal(write.status,'ordered')
  assert.equal(write.order_id,undefined)
})

test('a PDF-only selection cannot redeem an applied shipping voucher at zero savings',async()=>{
  const h=shippingHarness({freeShipping:true,pdfOffers:'fixture-story@17'})
  Object.assign(h.tables.cart_items[0],{product_type:'ebook',package_type:'digital',package_price_version:17,
    creations:{template_id:'fixture-story',preview_job_id:preview,customize_snapshot:{bookType:'digital'}}})
  const r=await h.paymentQuote()
  assert.equal(r.status,409)
  assert.equal((await r.json()).code,'checkout_offer_unavailable')
  assert.equal(h.stripeCalls.length,0)
  h.order.applied_shipping_discount_instrument_id=null
  assert.equal((await h.paymentQuote()).status,200)
})

test('a stale quantity patch cannot hide a detached row or undo a new guest order association', async()=>{
  for(const linked of [true,false]){
    const {h,line,request,creation}=harness()
    const guest='test-guest'
    const owner=h.mocks['@/lib/checkout-owner']
    owner.resolveCheckoutOwner=async()=>({ownerType:'anon',anonSessionId:guest})
    owner.ownerFilter=()=>({owner_type:'anon',column:'anon_session_id',value:guest})
    for(const entry of [line,creation]) Object.assign(entry,{owner_type:'anon',anon_session_id:guest,customer_id:null})
    const link=value=>({status:value?'ordered':'cart',order_id:value?h.order.order_id:null})
    Object.assign(line,link(linked))
    const db=h.mocks['@/lib/supabaseAdmin'].supabaseAdmin
    const from=db.from.bind(db)
    db.from=table=>{
      if(table==='creations') Object.assign(line,link(!linked))
      return from(table)
    }
    const patch=h.load('app/api/cart/route.ts').PATCH
    const result=await patch(request({cartItemId:item,quantity:3,expectedFormat:'basic',status:'cart'}))
    assert.equal(result.status,409)
    assert.equal(line.status,link(!linked).status)
    assert.equal(line.order_id,link(!linked).order_id)
    assert.equal(line.quantity,2)
  }
})
