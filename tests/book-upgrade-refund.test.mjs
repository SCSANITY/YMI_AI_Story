import assert from 'node:assert/strict'
import test from 'node:test'
import {loadUi} from './helpers/preview-uiux-harness.mjs'

const item = 'bbbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb'
const orderId = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'
const input = {item, payment:'pi_test', reference:'re_Test', minor:123}
function harness(admin, result = {data:false}) {
  const calls = []
  const {POST} = loadUi('app/api/admin/orders/[orderId]/upgrade-refund/route.ts',{
    '@/lib/adminAuth':{requireAdminCustomer:async()=>admin},
    '@/lib/http-response':{noStoreJson:Response.json.bind(Response)},
    '@/lib/supabaseAdmin':{supabaseAdmin:{rpc:async(name,args)=>{calls.push({name,args});return result}}},
  })
  return {calls,post:body=>POST(new Request('http://localhost',{method:'POST',body:JSON.stringify(body)}),
    {params:Promise.resolve({orderId})})}
}
test('refund registration authenticates and validates before making a single transaction call',async()=>{
  const guest = harness(null)
  assert.equal((await guest.post(input)).status,403)
  assert.equal(guest.calls.length,0)
  const h = harness({customer_id:'admin'})
  for (const invalid of [{minor:1.5},{minor:0},{item:'wrong'},{reference:'wrong'}]) {
    assert.equal((await h.post({...input,...invalid})).status,400)
  }
  assert.equal(h.calls.length,0)
  assert.deepEqual(await (await h.post({...input,actor:'ignored'})).json(),{printHold:false})
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls)),[{name:'record_book_upgrade_refund',args:{
    p_order:orderId,p_item:item,p_payment:'pi_test',p_refund:'re_Test',p_minor:123,p_actor:'admin'}}])
})
test('a different refund on the same payment returns a conflict',async()=>{
  const h = harness({customer_id:'admin'},{error:{code:'PT409'}})
  assert.equal((await h.post(input)).status,409)
})
