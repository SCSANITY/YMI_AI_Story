import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shippingHarness } from './helpers/shipping-discount-harness.mjs'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

function fixture(guest = false) {
  const h = shippingHarness({guest})
  const calls = [], expired = []
  const state = { id:'link-A', status:'open', payment:'unpaid', order:'order-A' }
  const sessions = h.mocks['@/lib/stripe'].getStripeServer().checkout.sessions
  sessions.retrieve = async id => ({ id, metadata:{order_id:state.order}, status:state.status, payment_status:state.payment })
  sessions.expire = async id => {
    expired.push(id)
    return { id, metadata:{order_id:state.order}, status:'expired', payment_status:'unpaid' }
  }
  h.mocks['@/lib/supabaseAdmin'].supabaseAdmin.rpc = async (name,args) => {
    assert.equal(name,'remove_checkout_items')
    calls.push(args)
    if (state.id && !args.p_expired_session) return { data:{state:'session',sessionId:state.id,orderId:args.p_order_id} }
    if (state.id !== args.p_expired_session) return {data:{state:'conflict'}}
    return {data:{state:'saved',count:args.p_item_ids.length}}
  }
  const checkout = h.load('app/api/orders/cancel/route.ts').POST
  const cart = h.load('app/api/cart/route.ts').DELETE
  const send = (fromCart=false,overrides={}) => (fromCart ? cart : checkout)(new Request('https://example.test',{
    method:fromCart?'DELETE':'POST', body:JSON.stringify({orderId:'order-A',cartItemIds:['one'],cartItemId:'one',...overrides}),
  }))
  return { send,calls,state,sessions,expired }
}

test('both entry points require exact confirmation before expiring an unpaid link',async()=>{
  for(const cart of [false,true]) {
    const f=fixture(cart)
    const first=await f.send(cart)
    assert.equal(first.status,409)
    const body=await first.json()
    assert.equal(body.code,'confirm_removal')
    assert.equal(JSON.stringify(body).includes(f.state.id),false)
    assert.equal(f.calls[0].p_action,cart?'remove':'return')
    assert.equal(f.calls[0].p_owner_id,cart?'test-guest':'test-customer')
    assert.equal(f.calls[0].p_expired_session,null)
    const {confirmation}=body
    assert.equal((await f.send(!cart,{confirmation})).status,409)
    assert.equal((await f.send(cart,{confirmation,cartItemId:'two',cartItemIds:['two']})).status,409)
    f.state.id='link-B'
    assert.equal((await f.send(cart,{confirmation})).status,409)
    assert.deepEqual(f.expired,[])
    const next=await (await f.send(cart)).json()
    assert.equal((await f.send(cart,{confirmation:next.confirmation})).status,200)
    assert.deepEqual(f.expired,['link-B'])
    assert.equal(f.calls.at(-1).p_expired_session,'link-B')
  }
})

test('skip expired unpaid prompts, never clear paid, uncertain or unrelated links',async()=>{
  for(const [status,payment,order,expected] of [
    ['expired','unpaid','order-A',200],['complete','unpaid','order-A',409],['expired','paid','order-A',409],
    ['open','unpaid','other',409],['open','no_payment_required','order-A',409],[null,'unpaid','order-A',409],
  ]) {
    const f=fixture()
    Object.assign(f.state,{status,payment,order})
    assert.equal((await f.send()).status,expected)
    assert.deepEqual(f.expired,[])
    assert.equal(f.calls.length,expected===200?2:1)
  }
  const f=fixture()
  f.sessions.retrieve=async()=>{throw Error('fixture')}
  assert.equal((await f.send()).status,503)
  assert.equal(f.calls.length,1)
  f.state.id=null
  assert.equal((await f.send()).status,200)
  assert.equal((await f.send(false,{cartItemIds:['one','one']})).status,400)
})

test('changed lock or an unconfirmed expiration never acknowledges a removal',async()=>{
  for(const valid of [true,false]){
    const f=fixture()
    const { confirmation }=await (await f.send()).json()
    f.sessions.expire=async id=>{
      f.state.id='link-B'
      return {id,metadata:{order_id:'order-A'},status:'expired',payment_status:valid?'unpaid':'paid'}
    }
    assert.equal((await f.send(false,{ confirmation })).status,409)
    assert.equal(f.calls.length,valid?3:2)
  }
})

test('keep or leave sends no follow-up, approval retries once and never loops on a new link',async()=>{
  for(const action of ['return','remove']) for(const scenario of ['keep','leave','approve','changed']){
    const calls=[]
    let current=true
    const fetch=async(path,options)=>{
      calls.push([path,JSON.parse(options.body)])
      if(calls.length===2&&scenario==='approve')return Response.json({ok:true})
      return Response.json({code:'confirm_removal',confirmation:'fixture'},{status:409})
    }
    const {requestBookRemoval}=loadUi('src/lib/book-removal.ts',{},{fetch})
    const result=await requestBookRemoval(action,'one','order',null,async()=>{
      if(scenario==='leave')current=false
      return scenario!=='keep'
    },()=>current)
    assert.equal(calls.length,['keep','leave'].includes(scenario)?1:2)
    assert.equal(calls[0][0],action==='return'?'/api/orders/cancel':'/api/cart')
    assert.equal(result.status,scenario==='approve'?'saved':scenario==='changed'?'failed':'cancelled')
    if(calls.length===2)assert.equal(calls[1][1].confirmation,'fixture')
  }
})
