import React from 'react'
import {createRoot} from 'react-dom/client'
import FinalsPage from '../app/admin/(protected)/finals/page'
import {OrderProductionSnapshot} from '../components/admin/sections/orders/OrderProductionSnapshot'

const proof='12345678-1234-4123-8123-123456789012'
const lines=['A','B'].map(letter=>({item:'item'+letter,order:'order'+letter,displayId:letter,edition:'Hardcover',quantity:1,released:letter==='A'}))
const [a,b]=lines
const now='2026-12-10T04:00:00Z'
const job={final_job_id:proof,job_id:'execution',order_id:a.order,cart_item_id:a.item,display_title:'Shared book',
  review_status:'released',released_at:now,print_status:'released',print_released_at:now,proof_revision:1,
  approved_pages:1,total_pages:1,created_at:now,updated_at:now,status:'done'}
const artifact=line=>({artifact_id:line.item,original_filename:line.displayId+'.pdf',size_bytes:180,
  verified_at:now,dedication_revision:1,status:line.released?'released':'verified',download_url:'/'+line.displayId+'.pdf'})
let releasedItem,previewItem
const nativeFetch=window.fetch.bind(window)
window.fetch=async (input,opts)=>{
  const url=new URL(input,location.href)
  const route=url.pathname.split('/').pop()
  let data={}
  if(route==='production') data={order:{displayId:b.displayId},jobs:[{key:b.item,cartItemId:b.item,finalJobId:proof,displayTitle:'Shared book',quantity:1,requiresPrint:true}]}
  if(route==='final-jobs') data={finalJobs:[job],total:1}
  if(route===proof) data={finalJob:job,pages:[],purchased_edition:'basic',shared_final:true,print_artifact:artifact(a)}
  if(route==='print-purchases') {
    const item=url.searchParams.get('item')
    data=item ? {artifact:artifact(lines.find(row=>row.item===item)),dedication:{revision:1,decision:'skipped',body:null}} : {lines,lineScoped:true}
  }
  if(route==='mail-preview'){
    previewItem=JSON.parse(opts.body).item
    data={recipient:previewItem+'@example.invalid',title:'Shared book',subject:'Print approval',fingerprint:'a'.repeat(64),
      html:'<div data-release-body><p>Book ready.</p><a href="#order">View order</a></div>'}
  }
  if(route==='release-print') {
    const request=JSON.parse(opts.body)
    if(request.item!==b.item || request.expectedArtifactId!==b.item || request.expectedRevision!==1) throw Error('Wrong print target')
    releasedItem=request.item
    b.released=true
    data={ok:true}
  }
  if(route==='print-notification') data={status:'sent'}
  return Response.json(data)
}
const root=createRoot(document.querySelector('#root'))
const button=label=>[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===label)
async function until(description,check){
  for(let i=0;i<200;i++){if(check())return;await new Promise(r=>setTimeout(r,25))}
  throw Error(description+' | '+document.body.innerText.slice(-700))
}
async function verify(){
  root.render(<OrderProductionSnapshot embedded orderId={b.order} mode="print" onClose={()=>{}}/>)
  const link=()=>document.querySelector('a[href*="/admin/finals"]')
  await until('Missing order link',link)
  link().onclick=event=>{event.preventDefault();history.pushState(null,'',event.currentTarget.href)}
  link().click()
  root.render(await FinalsPage({searchParams:Promise.resolve(Object.fromEntries(new URLSearchParams(location.search)))}))
  await until('B file missing',()=>document.querySelector('a[href="/B.pdf"]'))
  if(document.querySelector('a[href="/A.pdf"]')) throw Error('A file visible on B')
  const stage=()=>button('Release print version')?.parentElement.parentElement
  if(!stage()?.textContent.includes('Status: ready')) throw Error('Print status did not follow B')
  button('Release print version').click()
  await until('Incorrect recipient',()=>document.querySelector('dialog')?.textContent.includes('itemB@example.invalid'))
  if(previewItem!==b.item) throw Error('Preview read another purchase')
  document.querySelector('dialog input[type=checkbox]').click()
  await until('Cannot confirm print',()=>button('Release print & send email')?.disabled===false)
  button('Release print & send email').click()
  await until('B handoff not recorded',()=>releasedItem===b.item && button('Print Released'))
  if(!button('Print Released').parentElement.parentElement.textContent.includes('Status: released')) throw Error('B status did not update')
}
verify().then(()=>document.querySelector('output').textContent='PASS').catch(e=>document.querySelector('output').textContent=e.message).finally(()=>nativeFetch('/done'))
