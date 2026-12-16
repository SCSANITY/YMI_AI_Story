import test from 'node:test'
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
  assert.equal((await change({confirmation})).status,409)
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
