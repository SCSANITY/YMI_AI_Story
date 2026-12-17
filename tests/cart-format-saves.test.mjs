import assert from 'node:assert/strict'
import test from 'node:test'
import {loadUi} from './helpers/preview-uiux-harness.mjs'

const prices = { basic:49, digital:19, supreme:69 }
const make = (id, orderId) => ({
  id, orderId, quantity:2, creationId:'work-'+id, priceAtPurchase:49,
  book:{packagePricing:Object.fromEntries(Object.entries(prices).map(([key,effectivePriceUsd])=>[key,{effectivePriceUsd,version:4}]))},
  personalization:{bookType:'basic',previewJobId:'preview-'+id,childName:'Sample',textOverrides:{book_type:'basic',language:'en'}},
})
const turn = () => new Promise(resolve=>setImmediate(resolve))
function harness(shared=false) {
  const a=make('a',shared?'order':undefined),b=make('b',shared?'order':undefined)
  const calls=[],commits=[],questions=[]
  let reads=0,answer=true,rows=[a,b]
  const {CartFormatSaves}=loadUi('src/lib/cart-format-saves.ts',{},{
    setTimeout,clearTimeout,
    fetch:(url,init)=>new Promise(resolve=>{
      const body=JSON.parse(init.body)
      calls.push({url,body,init,respond:(data={},status=200)=>resolve(Response.json({
        packageType:body.package_type,priceAtPurchase:prices[body.package_type],
        packagePriceVersion:4,cartItemId:body.cart_item_id,...data,
      },{status}))})
    }),
  })
  const saves=new CartFormatSaves({
    changed(){},confirm:async target=>{questions.push(target);return answer},
    read:async()=>{reads++;return rows},commit:row=>commits.push(row),
  })
  return {saves,a,b,calls,commits,questions,setAnswer:x=>{answer=x},setRows:x=>{rows=x},get reads(){return reads}}
}

test('five rapid selections change the shown amount immediately and checkout sends only the last choice',async()=>{
  const h=harness(),{a,calls,saves,commits}=h
  for(const format of ['digital','basic','supreme','digital','supreme']){
    saves.choose(saves.display(a),format)
    assert.equal(saves.display(a).priceAtPurchase,prices[format])
  }
  assert.equal(a.priceAtPurchase,49)
  assert.equal(calls.length,0)
  const ready=saves.flush([a])
  assert.equal(calls.length,1)
  assert.equal(calls[0].body.expected_package_type,'basic')
  assert.equal(calls[0].body.package_type,'supreme')
  assert.equal(calls[0].body.expected_price_version,4)
  calls[0].respond()
  assert.equal(await ready,true)
  assert.equal(h.reads,0)
  assert.equal(commits[0].personalization.textOverrides.book_type,'supreme')
  assert.equal(commits[0].personalization.textOverrides.language,'en')
  assert.equal(commits[0].quantity,2)
})

test('reverting during debounce cancels the write; reverting after send compensates against the acknowledged edition',async()=>{
  const {a,calls,saves,commits}=harness()
  saves.choose(a,'digital');saves.choose(saves.display(a),'basic')
  assert.equal(await saves.flush([a]),true);assert.equal(calls.length,0)
  saves.choose(a,'digital')
  await new Promise(resolve=>setTimeout(resolve,330))
  assert.equal(calls.length,1)
  saves.choose(saves.display(a),'supreme');saves.choose(saves.display(a),'basic')
  const ready=saves.flush([a])
  calls[0].respond();await turn()
  assert.equal(saves.display(a).priceAtPurchase,49)
  assert.equal(calls.length,2)
  assert.equal(calls[1].body.expected_package_type,'digital')
  calls[1].respond()
  assert.equal(await ready,true);assert.equal(commits.at(-1).priceAtPurchase,49)
})

test('reselecting the in-flight edition avoids a duplicate write',async()=>{
  const {a,calls,saves}=harness()
  saves.choose(a,'supreme')
  const ready=saves.flush([a])
  saves.choose(a,'digital');saves.choose(a,'supreme')
  calls[0].respond();assert.equal(await ready,true)
  assert.equal(calls.length,1)
})

test('unrelated lines overlap, shared order waits for siblings even if only one is selected',async()=>{
  for(const shared of [true,false]){
    const {a,b,calls,saves}=harness(shared)
    saves.choose(a,'digital');saves.choose(b,'supreme')
    const first=saves.flush([a]),second=saves.flush([b])
    assert.equal(calls.length,shared?1:2)
    calls[0].respond();await turn()
    assert.equal(calls.length,2)
    calls[1].respond()
    assert.equal(await first,true);assert.equal(await second,true)
  }
})

test('stale confirmation never closes a link, cancellation keeps all books on the same order unchanged',async()=>{
  const h=harness(true),{a,b,saves,calls,questions}=h
  saves.choose(a,'digital')
  const ready=saves.flush([a])
  saves.choose(a,'supreme');saves.choose(b,'digital')
  const next=saves.flush([a])
  h.setAnswer(false)
  const challenge={code:'cart_format_confirmation',confirmation:'sample'}
  calls[0].respond(challenge,409);await turn()
  assert.equal(questions.length,0)
  calls[1].respond(challenge,409)
  assert.equal(await ready,false);assert.equal(await next,false)
  assert.deepEqual(questions,['supreme'])
  assert.equal(calls.length,2);assert.equal(saves.saving,false)
})

test('a lost success reads back once, a refused write stops checkout and an unknown read requires refresh',async()=>{
  for(const outcome of ['success','fail','unknown','conflict','wrongPrice']){
    const h=harness(),{a,calls,saves}=h
    saves.choose(a,'digital')
    const ready=saves.flush([a])
    if(outcome==='success')h.setRows([{...a,priceAtPurchase:19,personalization:{...a.personalization,bookType:'digital'}}])
    if(outcome==='unknown')h.setRows([])
    if(outcome==='conflict')calls[0].respond({code:'cart_format_conflict',error:'Refresh this book.'},409)
    else if(outcome==='wrongPrice')calls[0].respond({priceAtPurchase:999})
    else calls[0].respond({},503)
    assert.equal(await ready,outcome==='success')
    assert.equal(h.reads,1)
    if(outcome==='fail'){
      assert.equal(saves.issue(a.id).retry,'digital')
      assert.equal(await saves.flush([a]),false)
      saves.choose(a,'digital')
      const retry=saves.flush([a]);calls[1].respond()
      assert.equal(await retry,true)
    }
    if(outcome==='unknown')assert.equal(saves.issue(a.id).reload,true)
    if(outcome==='conflict')assert.equal(saves.issue(a.id).retry,undefined)
  }
})

test('an older failure reconciles before the newest write and identity disposal discards late results',async()=>{
  const h=harness(),{saves,a,calls,commits}=h
  saves.choose(a,'digital')
  const first=saves.flush([a])
  saves.choose(a,'supreme')
  const next=saves.flush([a])
  calls[0].respond({},503);await turn()
  assert.equal(calls.length,2)
  assert.equal(calls[1].body.expected_package_type,'basic')
  assert.equal(saves.display(a).priceAtPurchase,69)
  saves.dispose();calls[1].respond();await turn()
  assert.equal(await next,false);assert.equal(await first,false)
  assert.equal(commits.length,1);assert.equal(calls[1].init.signal.aborted,true)
})

test('a shared-work refusal keeps the previous choice and the specific message',async()=>{
  const {a,calls,saves}=harness()
  const error='This book is linked to more than one item.'
  saves.choose(a,'digital')
  const saved=saves.flush([a])
  calls[0].respond({code:'cart_format_shared',error},409)
  assert.equal(await saved,false)
  assert.equal(saves.issue(a.id).message,error)
  assert.equal(saves.display(a).personalization.bookType,'basic')
  assert.equal(saves.display(a).priceAtPurchase,49)
  assert.equal(saves.display(a).quantity,2)
  assert.equal(calls.length,1)
})

test('one embedded lock read handles cart-only, unpaid, paid and missing order relations',async()=>{
  for(const [rows,expected] of [[[],false],[[{order_id:null,orders:null}],'unpurchased'],
    [[{order_id:'o',orders:{order_status:'unpaid'}}],'unpurchased'],
    [[{order_id:'o',orders:[{order_status:'paid'}]}],'purchased'],
    [[{order_id:'o',orders:null}],'reject']]){
    let reads=0
    const db={from(name){assert.equal(name,'cart_items');reads++;return this},
      select(cols){assert.equal(cols,'order_id,orders!orders_checkout_id_fkey(order_status)');return this},
      eq(key,value){assert.equal(key,'creation_id');assert.equal(value,'creation');return {data:rows}}}
    const {loadCartFormatLockState}=loadUi('src/lib/purchase-state.ts',{'@/lib/supabaseAdmin':{supabaseAdmin:db},'server-only':{}})
    const result=loadCartFormatLockState('creation')
    if(expected==='reject')await assert.rejects(result,/Missing linked/)
    else{
      const lock=await result
      assert.equal(lock.hasCartAttachment,Boolean(expected))
      if(expected)assert.equal(lock.purchaseState,expected)
    }
    assert.equal(reads,1)
  }
})

test('a lost first receipt cannot silently reprice the latest queued choice or move it into checkout',async()=>{
  for (const saved of [false,true]) {
    const h=harness(),{a,calls,saves,commits}=h
    saves.choose(a,'digital')
    const first=saves.flush([a])
    saves.choose(saves.display(a),'supreme')
    const checkout=saves.flush([saves.display(a)])
    const pricing={...a.book.packagePricing,supreme:{version:5,effectivePriceUsd:99}}
    h.setRows([{...a,book:{packagePricing:pricing},priceAtPurchase:saved?19:49,
      personalization:{...a.personalization,bookType:saved?'digital':'basic'}}])
    calls[0].respond({},503)
    assert.equal(await first,false);assert.equal(await checkout,false)
    assert.equal(calls.length,1)
    assert.equal(commits[0].priceAtPurchase,saved?19:49)
    assert.equal(saves.issue(a.id).retry,undefined)
    assert.equal(saves.blocked(a.id),true)
  }
})
test('dedication lookup membership remains stable until a format is confirmed',async()=>{
  const {a,saves,calls,commits}=harness()
  saves.choose(a,'digital')
  assert.equal(saves.initialFormat(saves.display(a)),'basic')
  const pending=saves.flush([a])
  calls[0].respond();await pending
  assert.equal(saves.initialFormat(commits[0]),'digital')
})

test('early Checkout changes coalesce behind one order and serialize by its confirmed id', async () => {
  const {saves,a,b,calls,commits}=harness()
  let bind
  const checkout={order:new Promise(resolve=>{bind=resolve}),current:()=>true}
  const first=saves.choose(a,'digital',checkout)
  assert.equal(saves.display(a).priceAtPurchase,19)
  assert.equal(saves.choose(a,'supreme',checkout),first)
  saves.choose(b,'digital',checkout)
  const ready=saves.flush([a,b])
  await turn()
  assert.equal(calls.length,0)
  bind('new-order');await turn()
  assert.deepEqual(calls.map(c=>c.body.package_type),['supreme'])
  calls[0].respond();await turn()
  assert.equal(calls.length,2)
  calls[1].respond()
  assert.equal(await ready,true)
  assert.deepEqual(commits.map(row=>row.orderId),['new-order','new-order'])
})

test('Checkout with a failed, superseded or mismatched binding never patches a book', async () => {
  for(const [order,current] of [[null,true],['order',false],['different',true]]){
    const {saves,a,calls}=harness(true)
    const saved=saves.choose(a,'digital',{order:Promise.resolve(order),current:()=>current})
    assert.equal(await saves.flush([a]),false)
    assert.equal(await saved,false)
    assert.equal(calls.length,0)
    assert.equal(saves.display(a).priceAtPurchase,49)
  }
})
