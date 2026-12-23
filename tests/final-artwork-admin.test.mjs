import test from 'node:test'
import { loadUi } from './helpers/preview-uiux-harness.mjs'
import assert from 'node:assert/strict'
import { prepareArtworkPages } from '../src/lib/final-artwork-admin.ts'

const rows = Array.from({length:31}, (_,i) => ({page_index: i+11, output_order:i, source:i?'face':'cover', state:'ready', object_path:'image-'+i}))
test('only sign completed objects and keep missing or rejected pages visible', async () => {
  const mixed = rows.map(p => p.output_order === 4 ? {...p,state:'rejected'} : p)
  const pages = await prepareArtworkPages(mixed.reverse(), async keys => {
    assert.equal(keys.includes('image-4'),false)
    return new Map(keys.filter(k => k !== 'image-1').map(k => [k,'signed/'+k]))
  })
  assert.equal(pages[1].state,'unavailable')
  assert.equal(pages[4].url,null)
  assert.equal(pages[0].url,'signed/image-0')
  assert.ok(pages.every(p => !('object_path' in p)))
  for (const bad of [rows.slice(1),rows.map((p,i) => i===10? rows[1]:p)]) {
    await assert.rejects(prepareArtworkPages(bad, () => assert.fail('signed invalid layout')), /Incomplete/)
  }
})

test('the protected artwork endpoint signs only the verified automatic receipts for this Final',async()=>{
  const finalJobId='00000000-0000-4000-8000-000000000001'
  let admin=false, broken=false, calls=0, signs=0
  const client={
    async rpc(name,args){
      calls++
      assert.equal(name,'read_purchase_artwork_for_review')
      assert.equal(args.p_final_job,finalJobId)
      return broken ? {error:{message:'synthetic private error'}} :
        {data:rows.map((row,i)=>i===1?{...row,state:'needs_review',object_path:null}:row)}
    },
    storage:{from(bucket){
      assert.equal(bucket,'raw-private')
      return {async createSignedUrls(keys){
        signs++
        assert.equal(keys.length,30)
        assert.ok(!keys.includes('image-1'))
        return {data:keys.map(path=>({path,signedUrl:'synthetic'}))}
      }}
    }}
  }
  const {GET}=loadUi('app/api/admin/final-jobs/[finalJobId]/artwork/route.ts',{
    '@/lib/adminAuth':{requireAdminCustomer:async()=>admin},
    '@/lib/http-response':{noStoreJson:(body,init)=>Response.json(body,init)},
    '@/lib/supabaseAdmin':{supabaseAdmin:client}
  })
  const load=()=>GET(null,{params:Promise.resolve({finalJobId})})
  assert.equal((await load()).status,403)
  assert.equal(calls,0)
  admin=true
  const res=await load()
  assert.equal(res.status,200)
  const {pages}=await res.json()
  assert.equal(pages[1].state,'needs_review')
  assert.equal(pages[1].url,null)
  broken=true
  const err=await load()
  assert.equal(err.status,503)
  assert.ok(!(await err.text()).includes('synthetic private error'))
  assert.equal(signs,1)
})
