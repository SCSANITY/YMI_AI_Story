import React from 'react'
import { createRoot } from 'react-dom/client'
import { PdfVersionReview } from '../components/admin/final-review/PdfVersionReview'

const pages=Array.from({length:31},(_,i)=>({page_index:i+11,output_order:i,final_job_page_id:'p'+i,
  role:i?'final_interior':'final_front_cover',page_number:i||null,spread_index:Math.ceil(i/2),
  side:i?(i%2?'left':'right'):null,status:'manual_pending',has_approved_output:false}))
const artwork=pages.map((p,i)=>({...p,source:i?(i%2?'original':'face'):'cover',state:i===7?'needs_review':'ready',url:i===7?null:'/page.png'}))
const network=window.fetch.bind(window)
let fresh=false, downloaded, reads=0, chunks=[]
window.fetch=async (input,options)=>{
  if (String(input).endsWith('/artwork')) { reads++; return Response.json({pages:fresh?artwork.map(p=>({...p,state:'ready',url:'/page.png'})):artwork}) }
  if (String(input)==='/page.png' && options?.cache==='no-store') await new Promise(r=>setTimeout(r,15))
  if (String(input).startsWith('/api/')) return Response.json({})
  return network(input,options)
}
window.showSaveFilePicker=async()=>({createWritable:async()=>new WritableStream({write(data){chunks.push(data)},close(){downloaded='zip'}})})
HTMLAnchorElement.prototype.click=function(){downloaded=this.download}
const noop=()=>{}
const root=createRoot(document.getElementById('root'))
const show=on=>root.render(<PdfVersionReview faceSwapOnly={on} frozen={false} pages={pages} pageContract={{schema_version:3,asset_layout:'single-page'}}
  selectedJob={{final_job_id:'book',production_mode:'manual',status:'manual_pending'}} reviewNote="" setReviewNote={noop}
  busyAction={null} reviewPendingByPage={{}} uploadPendingByPage={{}} uploadErrorByPage={{}} approvePage={noop}
  markNeedsFix={noop} rerunPage={noop} approveAllPages={noop} exportApprovedSources={noop} openReplacementPicker={noop} onImageLoadError={noop}/>)
const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text)
async function until(fn){
  for(let i=0;i<500;i++){if(fn())return; await new Promise(r=>setTimeout(r,10))}
  throw new Error('Timed out: '+fn)
}
async function run(){
  show(true)
  await until(()=>button('View page 7'))
  const tile = i => document.querySelector('[data-order="'+i+'"]')
  await until(()=>tile(0)?.querySelector('img')?.complete)
  const first = tile(0).querySelector('img').src
  const rail = tile(0).parentElement
  if (tile(30).querySelector('img')) throw Error('Fetched offscreen artwork')
  rail.scrollLeft = rail.scrollWidth
  await until(()=>tile(30).querySelector('img')?.complete)
  if(tile(0).querySelector('img')?.src!==first || reads!==1) throw Error('Scrolling discarded artwork or reloaded manifest')
  document.querySelector('[aria-label="Refresh artwork"]').click()
  await until(()=>reads===2)
  if(tile(0).querySelector('img')?.src!==first) throw Error('Refresh cleared cached artwork')
  button('View page 7').click()
  await until(()=>button('Download page').disabled)
  if(!button('Download ZIP').disabled) throw Error('Incomplete ZIP enabled')
  button('Official review').click()
  await until(()=>document.querySelector('input[placeholder="Review note (optional)"]'))
  if(!document.querySelector('h4')?.textContent.includes('7')) throw Error('Selection lost entering review')
  button('Face swap only').click()
  await until(()=>document.querySelector('h4')?.textContent==='Page 7')
  document.querySelector('[aria-label="Previous page"]').click()
  await until(()=>!button('Download page').disabled)
  button('Download page').click()
  await until(()=>downloaded==='06-page03_R_A.png')
  fresh=true
  document.querySelector('[aria-label="Refresh artwork"]').click()
  await until(()=>!button('Download ZIP').disabled)
  button('Download ZIP').click()
  await until(()=>[...document.querySelectorAll('button:disabled')].some(b=>b.textContent.startsWith('Downloading')))
  await until(()=>downloaded==='zip')
  const archive = new TextDecoder().decode(await new Blob(chunks).arrayBuffer())
  for (const name of ['00-page00_R_A.png','01-page01_L_B.png','06-page03_R_A.png','30-page15_R_A.png']) {
    if(!archive.includes(name)) throw Error('Archive missing '+name)
  }
  await until(()=>document.querySelector('[role=status]')?.textContent.includes('ZIP saved'))
  show(false)
  await until(()=>!button('Face swap only') && document.querySelector('input[placeholder="Review note (optional)"]'))
}
run().then(()=>document.querySelector('output').textContent='PASS').catch(e=>document.querySelector('output').textContent=e.message).finally(()=>network('/done'))
