import React from 'react'
import { createRoot } from 'react-dom/client'
import { PdfVersionReview } from '../components/admin/final-review/PdfVersionReview'

const pages=Array.from({length:31},(_,i)=>({page_index:i+11,output_order:i,final_job_page_id:'p'+i,
  role:i?'final_interior':'final_front_cover',page_number:i||null,spread_index:Math.ceil(i/2),
  side:i?(i%2?'left':'right'):null,status:'manual_pending',has_approved_output:false}))
const cover = new URLSearchParams(location.search).get('cover') || 'cover'
const artwork=pages.map((p,i)=>({...p,source:i?(i%2?'original':'face'):cover,state:i===7?'needs_review':'ready',url:i===7?null:'/page.png'}))
const network=window.fetch.bind(window)
let fresh=false, downloaded, reads=0, chunks=[], denied=0
window.fetch=async (input,options)=>{
  if (String(input).endsWith('/artwork')) { reads++; if(denied) return new Response(null,{status:denied}); return Response.json({pages:fresh?artwork.map(p=>({...p,state:'ready',url:'/page.png'})):artwork}) }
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
  const enabled = label => button(label)?.disabled === false
  for (let attempt=0; attempt<2; attempt++) {
    downloaded=null
    button('Download page').click()
    await until(()=>downloaded==='page03_R_A.png' && enabled('Download page'))
    if (!document.querySelector('[role=status]')?.textContent.includes('Page ready')) throw Error('Missing page receipt')
  }
  fresh=true
  document.querySelector('[aria-label="Refresh artwork"]').click()
  await until(()=>enabled('Download ZIP'))
  for (let attempt=0; attempt<2; attempt++) {
    downloaded=null
    chunks=[]
    button('Download ZIP').click()
    await until(()=>[...document.querySelectorAll('button:disabled')].some(b=>b.textContent.startsWith('Downloading')))
    await until(()=>downloaded==='zip' && enabled('Download ZIP') && enabled('Download page'))
    if (!document.querySelector('[role=status]')?.textContent.includes('ZIP saved')) throw Error('Missing ZIP receipt')
    const archive = new TextDecoder().decode(await new Blob(chunks).arrayBuffer())
    // Each filename appears in the local file header and again in the central directory.
    const names = archive.match(/[A-Za-z0-9_-]+\.png/g) ?? []
    const expected = ['page00_R_A.png', ...Array.from({length:15}, (_,i)=>{
      const base='page'+String(i+1).padStart(2,'0')
      return [base+'_L_B.png',base+'_R_A.png']
    }).flat()].sort()
    if (names.join()!==[...expected,...expected].join()) throw Error('Unexpected archive names or order')
  }
  for (const [status, action] of [[403, 'refresh'], [404, 'download']]) {
    await until(()=>tile(0)?.querySelector('img')?.complete || tile(6)?.querySelector('img')?.complete)
    const priorThumb = document.querySelector('nav img').src
    denied=status
    if(action==='refresh') document.querySelector('[aria-label="Refresh artwork"]').click()
    else button('Download ZIP').click()
    await until(()=>!document.querySelector('nav[aria-label="Select artwork page"]') && button('Download page').disabled && button('Download ZIP').disabled)
    if(await network(priorThumb).then(()=>true,()=>false)) throw Error('Thumbnail was retained on access refusal')
    denied=0
    document.querySelector('[aria-label="Refresh artwork"]').click()
    await until(()=>enabled('Download ZIP'))
  }
  show(false)
  await until(()=>!button('Face swap only') && document.querySelector('input[placeholder="Review note (optional)"]'))
}
run().then(()=>document.querySelector('output').textContent='PASS').catch(e=>document.querySelector('output').textContent=e.message).finally(()=>network('/done'))
