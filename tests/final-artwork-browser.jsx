import React from 'react'
import { createRoot } from 'react-dom/client'
import { PdfVersionReview } from '../components/admin/final-review/PdfVersionReview'

const pages=Array.from({length:31},(_,i)=>({page_index:i+11,output_order:i,final_job_page_id:'p'+i,
  role:i?'final_interior':'final_front_cover',page_number:i||null,spread_index:Math.ceil(i/2),
  side:i?(i%2?'left':'right'):null,status:'manual_pending',has_approved_output:false}))
const artwork=pages.map((p,i)=>({...p,source:i?'face':'cover',state:i===7?'needs_review':'ready',url:i===7?null:'/page.png'}))
const network=window.fetch.bind(window)
let fresh=false, downloaded
window.fetch=async (input,options)=>{
  if (String(input).endsWith('/artwork')) return Response.json({pages:fresh?artwork.map(p=>({...p,state:'ready',url:'/page.png'})):artwork})
  if (String(input).startsWith('/api/')) return Response.json({})
  return network(input,options)
}
window.showSaveFilePicker=async()=>({createWritable:async()=>new WritableStream({write(){},close(){downloaded='zip'}})})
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
  await until(()=>downloaded==='06-face.png')
  fresh=true
  document.querySelector('[aria-label="Refresh artwork"]').click()
  await until(()=>!button('Download ZIP').disabled)
  button('Download ZIP').click()
  await until(()=>downloaded==='zip')
  show(false)
  await until(()=>!button('Face swap only') && document.querySelector('input[placeholder="Review note (optional)"]'))
}
run().then(()=>document.querySelector('output').textContent='PASS').catch(e=>document.querySelector('output').textContent=e.message).finally(()=>network('/done'))
