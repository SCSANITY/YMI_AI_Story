import assert from 'node:assert/strict'
import test from 'node:test'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

function scenario(sessionStatus='open', mode='test') {
  const row={order_id:'book',order_status:'unpaid',checkout_session_id:'cs_fixture',payment_id:null}
  const session={status:sessionStatus,payment_status:sessionStatus==='complete'?'paid':'unpaid',
    client_reference_id:'book',metadata:{order_id:'book',purchase_source:'christmas-gift'},livemode:mode==='live'}
  const events=[]
  const sessions={
    async retrieve(){events.push('read');return {...session}},
    async expire(){events.push('expire');session.status='expired';return {...session}},
  }
  const db={from(name){
    assert.equal(name,'orders')
    const filters=[]
    let changes
    const query={
      update(value){changes=value;return query},select(){return query},
      eq(key,value){filters.push([key,value]);return query},is(key,value){return query.eq(key,value)},
      maybeSingle(){
        if(!filters.every(([k,v])=>row[k]===v)) return {data:null,error:null}
        Object.assign(row,changes);events.push('write');return {data:{...row},error:null}
      },
      single(){return {data:{...row},error:null}},
    }
    return query
  }}
  const {cancelGiftOrder:cancel}=loadUi('src/lib/christmas-gift-session.ts',{
    '@/lib/supabaseAdmin':{supabaseAdmin:db},'@/lib/stripe':{getStripeServer:()=>({checkout:{sessions}})},
    '@/lib/christmas-gift-mode':{giftCheckoutMode:()=>mode},
    '@/lib/checkout-session-lock':{},
    '@/lib/christmas-gift-quote-server':{GiftCheckoutError:class extends Error{}},
  })
  return {row,session,sessions,events,cancel:()=>cancel(row.order_id,row.checkout_session_id)}
}
test('cancel closes the exact open Stripe session before marking the order and repeats safely',async()=>{
  const h=scenario()
  await h.cancel();await h.cancel()
  assert.equal(h.row.order_status,'cancelled')
  assert.deepEqual(h.events,['read','expire','write','read'])
})
test('prior expiry and an order without a payment session can be cancelled',async()=>{
  const h=scenario('expired')
  await h.cancel();assert.deepEqual(h.events,['read','write'])
  const fresh=scenario()
  fresh.row.checkout_session_id=null
  await fresh.cancel();assert.deepEqual(fresh.events,['write'])
})
test('payment winning the Stripe race preserves the order for confirmation',async()=>{
  const h=scenario()
  h.sessions.expire=async()=>{h.session.status='complete';h.session.payment_status='paid';throw Error('completed')}
  await assert.rejects(h.cancel(),/Payment is in progress or complete/)
  assert.equal(h.row.order_status,'unpaid')
})
test('uncertain expiry, wrong session ownership and replaced sessions cannot cancel the order',async()=>{
  const unknown=scenario()
  unknown.sessions.expire=async()=>{throw Error('unexpected response')}
  await assert.rejects(unknown.cancel())
  const wrong=scenario()
  wrong.session.client_reference_id='another'
  await assert.rejects(wrong.cancel())
  const replaced=scenario()
  replaced.sessions.expire=async()=>{replaced.row.checkout_session_id='new_session';return {...replaced.session,status:'expired'}}
  await assert.rejects(replaced.cancel(),/order changed/)
  for(const h of [unknown,wrong,replaced]) assert.equal(h.row.order_status,'unpaid')
})

test('My Orders cancellation uses the owned gift receipt and leaves its cart line in place',async()=>{
  const h=scenario()
  const line={owner_type:'customer',customer_id:'buyer',status:'ordered'}
  const db={from(table){
    const q={select(){return q},eq(){return q},
      maybeSingle(){return {data:{...h.row,customer_id:'buyer',book_song_purchases:[{order_id:'book'}]}}},
      then(resolve){assert.equal(table,'cart_items');return Promise.resolve({data:[line]}).then(resolve)},
    }
    return q
  }}
  let customer='buyer'
  const route=loadUi('app/api/orders/[orderId]/route.ts',{
    'next/server':{NextResponse:Response},'@/lib/http-response':{noStoreJson:(body,init)=>Response.json(body,init)},
    '@/lib/supabaseAdmin':{supabaseAdmin:db},'@/lib/discounts':{},'@/lib/customer-orders-server':{},
    '@/lib/order-materials-server':{},'@/lib/stripe':{},
    '@/lib/checkout-owner':{parseOrderReference:()=>({column:'order_id',value:'book'}),
      resolveCheckoutOwner:()=>({ownerType:'customer',customerId:customer})},
    '@/lib/christmas-gift-mode':{giftCheckoutMode:()=>true},
    '@/lib/christmas-gift-quote-server':{GiftCheckoutError:class extends Error{}},
    '@/lib/christmas-gift-session':{cancelGiftOrder:h.cancel},
  },{URL})
  const remove=(origin='http://localhost')=>route.DELETE(new Request('http://localhost/api/orders/book',
    {method:'DELETE',headers:{Origin:origin}}),{params:Promise.resolve({orderId:'book'})})
  customer='other'
  assert.equal((await remove()).status,403)
  customer='buyer'
  assert.equal((await remove('http://other.test')).status,403)
  assert.deepEqual(h.events,[])
  assert.equal((await remove()).status,200)
  assert.deepEqual(await (await remove()).json(),{orderStatus:'cancelled'})
  assert.equal(line.status,'ordered')
  assert.deepEqual(h.events,['read','expire','write'])
})

test('live cancellation checks session mode as well as order ownership', async () => {
  const live = scenario('open', 'live')
  await live.cancel()
  assert.equal(live.row.order_status, 'cancelled')
  const mismatch = scenario('open', 'live')
  mismatch.session.livemode = false
  await assert.rejects(mismatch.cancel())
  assert.deepEqual(mismatch.events, ['read'])
})
