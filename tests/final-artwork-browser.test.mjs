import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const chrome=process.env.CHROME_BIN || [process.env.ProgramFiles && path.join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),'/usr/bin/chromium','/usr/bin/google-chrome'].find(p=>p&&existsSync(p))
const cases = ['cover','gift_cover'].map(cover => ({
  name: cover+' artwork and official review share a page and scope their controls',
  fixture:'final-artwork-browser.jsx', query:'?cover='+cover,
}))
cases.push({name:'Order B opens its own Print file and confirms its own email on a shared proof',
  fixture:'print-purchase-browser.jsx', query:''})
for (const {name,fixture,query} of cases) test(name, {skip:!chrome},async()=>{
  const {outputFiles}=await build({entryPoints:[fileURLToPath(new URL('./'+fixture,import.meta.url))],plugins:[{name:'local-client',setup(b){b.onResolve({filter:/^@\/lib\/supabase$/},()=>({path:'fake',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const supabase = {}'}))}}],external:['/admin/studio-night.webp'],outfile:'fixture.js',bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}})
  const done=Promise.withResolvers()
  const server=createServer((req,res)=>{
    if(req.url==='/wait') { void done.promise.then(()=>res.writeHead(204).end()); return }
    if(req.url==='/done'){done.resolve();res.end();return}
    if(req.url==='/fixture.js'){res.end(outputFiles.find(file=>file.path.endsWith('.js')).contents);return}
    if(req.url==='/page.png'){res.writeHead(200,{'content-type':'image/png'}).end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWP4z8CAFWEXHbQSACj/P8FTKqelAAAAAElFTkSuQmCC','base64'));return}
    res.setHeader('content-type','text/html');res.end('<!doctype html><meta charset=utf-8><style>nav[aria-label="Select artwork page"]{display:flex;width:400px;overflow-x:auto}nav[aria-label="Select artwork page"] button{flex:0 0 64px}nav img{width:48px}</style><div id=root></div><output></output><script src=/fixture.js></script><img hidden src=/wait>')
  })
  const dir=await mkdtemp(path.join(tmpdir(),'ymi-artwork-ui-'))
  try{
    server.listen(0,'127.0.0.1');await once(server,'listening')
    const {stdout}=await promisify(execFile)(chrome,['--headless=new','--disable-background-networking','--user-data-dir='+dir,'--dump-dom','http://127.0.0.1:'+server.address().port+'/'+query],{windowsHide:true,timeout:40000,maxBuffer:2097152})
    assert.equal(stdout.match(/<output>(.*?)<\/output>/s)?.[1],'PASS',stdout.match(/<output>(.*?)<\/output>/s)?.[1] || stdout.slice(0,2000))
  }finally{done.resolve();server.closeAllConnections();server.close();await rm(dir,{recursive:true,force:true,maxRetries:5})}
})
