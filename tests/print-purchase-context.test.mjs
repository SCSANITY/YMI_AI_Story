import assert from 'node:assert/strict'
import test from 'node:test'
import {hookHarness,loadUi} from './helpers/preview-uiux-harness.mjs'

test('switching purchases clears the old file immediately and ignores a slow earlier response', async () => {
  const a={order:'a',item:'first'}, b={order:'b',item:'second'}
  const requests = new Map()
  const ui=hookHarness('components/admin/final-review/usePrintPurchase.ts','usePrintPurchase',{
    globals:{fetch:url=>new Promise(resolve=>requests.set(url,resolve))}
  })
  const url='/api/admin/final-jobs/proof/print-purchases'
  const respond=async (path,data) => {
    requests.get(path)({ok:true,json:async()=>data})
    await new Promise(resolve=>setImmediate(resolve))
  }
  ui.render('proof')
  await respond(url,{lines:[a,b],lineScoped:true})
  assert.equal(ui.render().selected,null)
  ui.render().select('first')
  assert.equal(ui.render().ready,false)
  ui.render().select('second')
  assert.equal(ui.render().ready,false)
  await respond(url+'?item=second',{artifact:'B'})
  assert.equal(ui.render().detail.artifact,'B')
  await respond(url+'?item=first',{artifact:'A'})
  assert.equal(ui.render().detail.artifact,'B')
  ui.unmount()
})

test('release sends the file, purchase, revision and notice for B even when A owns the Final',async () => {
  const calls=[]
  const mod=loadUi('app/api/admin/final-jobs/[finalJobId]/release-print/route.ts',{
    '@/lib/adminAuth':{requireAdminCustomer:async()=>({customer_id:'admin'})},
    '@/lib/http-response':{noStoreJson:data=>data},
    '@/lib/manual-print-artifact':{isUuid:()=>true},
    '@/lib/release-mail-body':{validatedReleaseNote:()=>''},
    '@/lib/print-purchase-server':{resolvePrintTarget:async(job,item)=>({scoped:true,line:{item},final:{cart_item_id:'A'}})},
    '@/lib/supabaseAdmin':{supabaseAdmin:{rpc:async(name,args)=>{calls.push([name,args]);return {data:'released'}}}},
    '@/lib/print-release-notice-server':{dispatchPrintNotice:async(...args)=>{calls.push(args);return 'sent'}},
  })
  const res=await mod.POST({json:async()=>({item:'B',expectedArtifactId:'fileB',expectedRevision:2})},{params:{finalJobId:'shared'}})
  assert.equal(res.noticeStatus,'sent')
  assert.equal(calls[0][0],'release_line_print_with_notice')
  assert.equal(calls[0][1].p_item,'B')
  assert.equal(calls[0][1].p_artifact,'fileB')
  assert.equal(calls[0][1].p_proof,2)
  assert.deepEqual(calls[1],['shared','B'])
})
