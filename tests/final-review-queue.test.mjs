import test from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { loadUi, uiNodes, uiText } from './helpers/preview-uiux-harness.mjs'

const { finalLifecycle, jobMatchesQueueFilter, reviewStages } = loadUi('src/lib/final-review-queue.ts')
const now = Date.parse('2026-12-23T01:00:00Z')
const sent = new Date(now - 54 * 3600000).toISOString()
const book = { orders:{order_status:'paid'}, review_status:'pending', print_status:'locked', purchase_print_stage:'pending',
  pdf_only:false, proof_draft_open:false, released_at:null, email_sent_at:null, print_released_at:null }
const proof = { ...book, review_status:'released', released_at:sent, email_sent_at:sent, print_status:'pending' }
const digital = {pdf_only:true,purchase_print_stage:'unlinked'}
const delivered = {orders:{order_status:'delivered'}}
const stages = row => Array.from(reviewStages).filter(stage=>jobMatchesQueueFilter(row,stage,now))

test('manual delivery overrides unfinished physical work without marking it released', () => {
  const handDelivered = {...book,...delivered}
  assert.deepEqual(stages(handDelivered),['all','delivered'])
  assert.equal(handDelivered.review_status,'pending')
  assert.equal(handDelivered.print_status,'locked')
  assert.deepEqual(stages({...proof,...delivered}),['all','delivered'])
  assert.deepEqual(stages({...book,...digital,...delivered}),['active','all','pdf_review'])
  assert.deepEqual(stages({...proof,...digital,...delivered}),['all','completed'])
  for (const order_status of ['cancelled','refunded']) {
    assert.deepEqual(stages({...proof,orders:{order_status}}),['all'])
    assert.deepEqual(stages({...book,...digital,orders:{order_status}}),['all'])
  }
})

test('a released sibling does not complete this line or start its review clock', () => {
  const printed={...proof,purchase_print_stage:'released'}
  const repeat={...book,quantity:3}
  assert.deepEqual(stages(printed),['all','completed'])
  assert.deepEqual(stages(repeat),['active','all','pdf_review'])
  assert.deepEqual(stages(proof),['active','all','reply_check','print_pending'])
  assert.equal(jobMatchesQueueFilter(proof,'reply_check',now-1),false)
  assert.deepEqual(stages({...proof,email_sent_at:null}),['active','all','print_pending'])
  assert.deepEqual(stages({...proof,proof_draft_open:true}),['active','all','pdf_review'])
  assert.deepEqual(stages({...proof,purchase_print_stage:'unlinked'}),['all'])
  assert.equal(finalLifecycle({...printed,...delivered}),'delivered')
})

test('one card per line, real production state and correct detail identity even with duplicate titles', () => {
  const {JobQueue}=loadUi('components/admin/final-review/JobQueue.tsx',{
    react:{useState:fn=>[fn(),()=>{}],useEffect:()=>{}},
  })
  const jobs=[{...book,quantity:3},{...proof,...delivered},{...book,...delivered},{...proof,...digital}]
    .map((row,i)=>({...row,final_job_id:'final-'+i,cart_item_id:'line-'+i,order_id:'order-'+i,
      display_title:'Same story',total_pages:31,approved_pages:0,release_mode:'manual'}))
  const selected=[]
  const ui=JobQueue({jobs,totalJobs:44,selectedJobId:null,loadingJobs:false,emptyLabel:'',onSelectJob:id=>selected.push(id)})
  const cards=uiNodes(ui).filter(node=>node.type==='button')
  assert.equal(cards.length,4)
  assert.match(uiText(ui),/44 jobs/)
  assert.match(uiText(cards[0]),/×3/)
  assert.match(uiText(cards[1]),/Delivered/)
  assert.doesNotMatch(uiText(cards[1]),/Check customer replies/)
  assert.match(uiText(cards[2]),/Delivered.*PDF pending.*Print locked/)
  assert.match(uiText(cards[3]),/Completed/)
  assert.doesNotMatch(uiText(cards[3]),/Print /)
  for (const card of cards) card.props.onClick()
  assert.deepEqual(selected,jobs.map(row=>row.final_job_id))
})

test('page two counts purchases once and reads quantity only from a matching purchase', async () => {
  const rows=Array.from({length:45},(_,i)=>({
    ...book, final_job_id:'review-'+i, job_id:'job-'+i, order_id:'order-'+i, cart_item_id:'item-'+i,
    creation_id:'creation-'+i, template_id:'Story', creations:{customize_snapshot:{childName:'Mia'}},
    purchased_line:{status:'ordered',order_id:'order-'+i,final_job_id:'job-'+i,creation_id:'creation-'+i,
      product_type:'physical',package_type:'basic',quantity:i===40?3:1}
  }))
  rows[41].purchased_line.final_job_id='job-40'
  rows[41].purchased_line.quantity=8
  const client=createClient('https://local.invalid','fixture',{global:{fetch:async input=>{
    const url=new URL(input)
    if(url.pathname.endsWith('/jobs'))return Response.json([])
    assert.ok(url.pathname.endsWith('/admin_archive_review_queue'))
    assert.equal(url.searchParams.get('offset'),'40')
    assert.equal(url.searchParams.get('limit'),'40')
    return Response.json(rows.slice(40),{headers:{'content-range':'40-44/45'}})
  }}})
  const {GET}=loadUi('app/api/admin/final-jobs/route.ts',{
    '@/lib/supabaseAdmin':{supabaseAdmin:client},
    '@/lib/adminAuth':{requireAdminCustomer:async()=>({customer_id:'demo'})},
    '@/lib/http-response':{noStoreJson:(body,init)=>Response.json(body,init)}
  },{URL})
  const res=await GET(new Request('https://local.invalid/finals?page=2'))
  const page=await res.json()
  assert.equal(page.total,45)
  assert.equal(page.finalJobs.length,5)
  assert.equal(page.finalJobs[0].quantity,3)
  assert.equal(page.finalJobs[1].quantity,undefined)
  assert.equal(page.finalJobs[1].purchased_edition,null)
  assert.ok(page.finalJobs.every(row=>!('creations' in row || 'purchased_line' in row)))
})

test('an emptied last page recovers once with the same lifecycle and edition filters', async () => {
  let error='PGRST103'
  const offsets=[]
  const client=createClient('https://local.invalid','fixture',{global:{fetch:async input=>{
    const params=new URL(input).searchParams
    offsets.push(params.get('offset'))
    assert.equal(params.get('edition_line.package_type'),'eq.basic')
    assert.equal(params.get('ended'),'is.null')
    if(params.get('offset')!=='0')return Response.json({code:error,message:'out of range'},{status:416,headers:{'content-range':'*/39'}})
    return Response.json([],{headers:{'content-range':'*/0'}})
  }}})
  const {GET}=loadUi('app/api/admin/final-jobs/route.ts',{
    '@/lib/supabaseAdmin':{supabaseAdmin:client},
    '@/lib/adminAuth':{requireAdminCustomer:async()=>({customer_id:'demo'})},
    '@/lib/http-response':{noStoreJson:(body,init)=>Response.json(body,init)}
  },{URL})
  const load=()=>GET(new Request('https://local.invalid/finals?page=2&edition=basic'))
  assert.equal((await (await load()).json()).page,1)
  assert.deepEqual(offsets,['40','0'])
  error='OTHER'
  assert.equal((await load()).status,500)
  assert.deepEqual(offsets,['40','0','40'])
})

test('lifecycle filters combine with search, edition and exact paging before range', async () => {
  const calls=[]
  const client=createClient('https://local.invalid','fixture',{global:{fetch:async(input,opts)=>{
    calls.push(new URL(input).searchParams)
    assert.match(new Headers(opts.headers).get('prefer'),/count=exact/)
    return Response.json([],{headers:{'content-range':'*/0'}})
  }}})
  const {GET}=loadUi('app/api/admin/final-jobs/route.ts',{
    '@/lib/supabaseAdmin':{supabaseAdmin:client},
    '@/lib/adminAuth':{requireAdminCustomer:async()=>({customer_id:'demo'})},
    '@/lib/http-response':{noStoreJson:(body,init)=>Response.json(body,init)}
  },{URL})
  for(const stage of [...reviewStages,undefined]){
    const request=new URL('https://local.invalid/finals?search=Mia&page=2&edition=supreme')
    if(stage)request.searchParams.set('stage',stage)
    const res=await GET(new Request(request))
    assert.equal(res.status,200)
    const params=calls.pop()
    assert.equal(params.get('offset'),'40')
    assert.equal(params.get('limit'),'40')
    assert.match(params.get('select'),/package_type,quantity/)
    assert.equal(params.get('search_order.display_id'),'ilike.*Mia*')
    const filters=params.getAll('or').join(' ')
    assert.match(filters,/edition_line.not.is.null/)
    if(stage==='all'){assert.equal(params.get('ended'),null);continue}
    assert.equal(params.get('ended.order_status'),'in.(cancelled,refunded)')
    assert.equal(params.get('ended'),'is.null')
    assert.equal(params.get('delivered.order_status'),'eq.delivered')
    if(stage==='delivered'){
      assert.equal(params.get('delivered'),'not.is.null')
      assert.equal(params.get('pdf_only'),'eq.false')
    }else assert.match(filters,/pdf_only.eq.true,delivered.is.null/)
    if(!stage||stage==='active')assert.match(filters,/review_status.neq.released,and\(pdf_only.eq.false,purchase_print_stage.eq.pending\)/)
    if(stage==='completed')assert.equal(params.get('proof_draft_open'),'eq.false')
  }
  const invalid=await GET(new Request('https://local.invalid/finals?stage=nonsense'))
  assert.equal(invalid.status,400)
  assert.equal(calls.length,0)
})
