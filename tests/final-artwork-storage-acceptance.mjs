// Opt-in only. Run from the Web candidate. A12_URL and A12_DB must point to a fresh,
// disposable loopback Supabase stack. A12_SERVICE / A12_ANON are its synthetic keys.
// A12_DATABASE is the paired database worktree. A12_PG and A12_PLAYWRIGHT point
// to local pg and playwright-core installations; CHROME_BIN can override Chrome.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {spawn, execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {createRequire} from 'node:module'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {createClient} from '@supabase/supabase-js'
import {createServerClient} from '@supabase/ssr'
import sharp from 'sharp'

const env=process.env
assert.equal(env.A12_DISPOSABLE,'1','Supply a dedicated disposable stack')
assert.equal(new URL(env.A12_DB).hostname,'127.0.0.1')
assert.equal(new URL(env.A12_URL).hostname,'127.0.0.1')
const require=createRequire(import.meta.url)
const pg=new (require(env.A12_PG).Client)({connectionString:env.A12_DB})
const {chromium}=require(env.A12_PLAYWRIGHT)
const work=fs.mkdtempSync(path.join(env.A12_HOST_TEMP || tmpdir(),'ymi-artwork-download-'))
const sql = name => fs.readFileSync(path.join(env.A12_DATABASE,'migrations',name),'utf8')
const web=process.cwd()
const review=crypto.randomUUID(), job=crypto.randomUUID()
const api=createClient(env.A12_URL,env.A12_SERVICE,{auth:{persistSession:false,autoRefreshToken:false}})
const bucket=api.storage.from('raw-private')
const expected=[]
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')

async function setup(){
  const users=await api.auth.admin.listUsers()
  assert.equal(users.error,null)
  assert.equal(users.data.users.length,0,'Acceptance requires an empty Auth project')
  const objects=await bucket.list()
  assert.equal(objects.error,null)
  assert.equal(objects.data.length,0,'Acceptance requires an empty raw-private bucket')
  const {rows:[{occupied}]}=await pg.query("select exists(select from pg_tables where schemaname='public') occupied")
  assert.equal(occupied,false,'Acceptance requires an empty public schema')
  await pg.query(`set search_path=public; create table customers(customer_id uuid primary key default gen_random_uuid(),auth_user_id uuid unique,role text,email text,display_name text);
    grant select on customers to service_role;
    create table jobs(job_id uuid primary key,job_type text,input_snapshot jsonb,output_assets jsonb);
    create table final_jobs(final_job_id uuid primary key,job_id uuid,total_pages int);
    create table final_job_pages(final_job_page_id uuid primary key,final_job_id uuid,page_index int);
    create table final_artwork_page_results(final_job_page_id uuid primary key,state text);
    create table final_artwork_face_attempts(job_id uuid,page_index int,attempt_no int,attempt_id uuid,state text);`)
  await pg.query(sql('20261204193802_read_purchased_artwork_pages.sql'))
  const manifest=[]
  for(let i=0;i<31;i++){
    const index=41-i, id=crypto.randomUUID(), attempt=crypto.randomUUID()
    const source=i===0?'cover':i%2?'face':'original'
    const ext=source==='face'?'png':'webp'
    const filename=String(i).padStart(2,'0')+'-page'+String(Math.ceil(i/2)).padStart(2,'0')+'_'+(i%2?'L':'R')+'_'+(source==='original'?'B':'A')+'.'+ext
    const object='jobs/'+job+'/artwork/page_'+index+'/'+(source==='face'?attempt+'.png':'source.webp')
    const bytes=await sharp({create:{width:12,height:12,channels:3,background:{r:8*i,g:80,b:100}}}).toFormat(ext).toBuffer()
    manifest.push({page_index:index,output_order:i,role:i?'final_interior':'final_front_cover',enable_face_swap:source==='face',template_image:'p'+i+'.'+ext})
    await pg.query('insert into final_job_pages values($1,$2,$3)',[id,review,index])
    await pg.query("insert into final_artwork_page_results values($1,'ready')",[id])
    if(source==='face') await pg.query("insert into final_artwork_face_attempts values($1,$2,1,gen_random_uuid(),'rejected'),($1,$2,2,$3,'ready')",[job,index,attempt])
    expected.push({object,filename,bytes,ext})
    if(i!==7)await upload(expected[i])
  }
  await pg.query("insert into jobs values($1,'final',$2,$3)",[job,{final_artwork_mode:'purchased_preview_v1',purchased_preview:{cover_path:'synthetic/cover.webp'}},{pages:manifest.reverse()}])
  await pg.query('insert into final_jobs values($1,$2,31)',[review,job])
  await pg.query("notify pgrst, 'reload schema'")
}
async function upload(p){
  const {error}=await bucket.upload(p.object,p.bytes,{contentType:'image/'+p.ext})
  assert.equal(error,null)
}
async function identity(role){
  const email=role+'@example.test', password=crypto.randomBytes(24).toString('hex')
  const {data,error}=await api.auth.admin.createUser({email,password,email_confirm:true})
  assert.equal(error,null)
  await pg.query('insert into customers(auth_user_id,role,email) values($1,$2,$3)',[data.user.id,role,email])
  let saved=[]
  const ssr=createServerClient(env.A12_URL,env.A12_ANON,{cookieOptions:{name:'a12-session'},cookies:{getAll:()=>[],setAll:cs=>{saved=cs}}})
  assert.equal((await ssr.auth.signInWithPassword({email,password})).error,null)
  assert.ok(saved.length>0)
  return saved.map(({name,value})=>({name,value}))
}
async function startHost(){
  // Mount the actual GET handler, cookie reader, customer-role guard and panel
  // inside Next. The host excludes production .env files and unrelated routes.
  const route='app/api/admin/final-jobs/[finalJobId]/artwork/route.ts'
  const files=[route,'components/admin/final-review/FinalArtworkPanel.tsx','components/admin/final-review/useArtworkFilmstrip.ts','components/admin/final-review/thumbnail.tsx',...[
    'adminAuth','authenticated-user','authenticated-claims','supabaseServer','supabase-public-key','supabase-session-cookie',
    'supabaseAdmin','supabase-service-credential','a9-diagnostics','http-response','final-artwork-admin','admin-approved-source-export-client',
  ].map(n=>'src/lib/'+n+'.ts')]
  for(const f of files){fs.mkdirSync(path.dirname(path.join(work,f)),{recursive:true});fs.copyFileSync(path.join(web,f),path.join(work,f))}
  fs.symlinkSync(fs.realpathSync('node_modules'),path.join(work,'node_modules'),'junction')
  const write=(f,s)=>fs.writeFileSync(path.join(work,f),s)
  write('package.json','{"name":"artwork-acceptance","private":true}')
  write('tsconfig.json',JSON.stringify({compilerOptions:{paths:{'@/*':['./src/*']},jsx:'react-jsx'}}))
  write('app/layout.jsx','export default function Layout({children}){return <html lang="en"><body>{children}</body></html>}')
  write('app/page.jsx',`'use client';import {useState} from 'react';import {FinalArtworkPanel} from '../components/admin/final-review/FinalArtworkPanel';export default function Page(){const [p,set]=useState(41);return <FinalArtworkPanel job="${review}" reviewPages={Array.from({length:31},(_,i)=>({page_index:41-i,spread_index:Math.ceil(i/2),side:i%2?'left':'right'}))} selected={p} onSelect={set}/>}`)
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening')
  const port=probe.address().port;await new Promise(r=>probe.close(r))
  write('host.cjs',`const app=require('next')({dev:true,webpack:true,dir:__dirname,hostname:'127.0.0.1',port:${port}});app.prepare().then(()=>require('http').createServer(app.getRequestHandler()).listen(${port},'127.0.0.1'))`)
  const vars={...env, NEXT_TELEMETRY_DISABLED:'1',NODE_ENV:'development',NEXT_PUBLIC_SUPABASE_URL:env.A12_URL,SUPABASE_URL:env.A12_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY:env.A12_ANON,SUPABASE_SERVICE_ROLE_KEY:env.A12_SERVICE,NEXT_PUBLIC_SUPABASE_SESSION_COOKIE_NAME:'a12-session'}
  delete vars.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;delete vars.SUPABASE_SECRET_KEY
  const log=fs.openSync(path.join(work,'next.log'),'w')
  const child=spawn(process.execPath,['host.cjs'],{cwd:work,env:vars,stdio:['ignore',log,log],windowsHide:true})
  fs.closeSync(log)
  return {child,site:'http://127.0.0.1:'+port}
}
let host,browser,passed=false
try{
  await pg.connect();await setup()
  const admin=await identity('admin'),customer=await identity('customer')
  host=await startHost()
  const {site}=host, route='/api/admin/final-jobs/'+review+'/artwork'
  let health
  for(let i=0;i<100;i++){try{health=await fetch(site+route);break}catch{await delay(200)}}
  assert.equal(health?.status,403,'Anonymous request must be refused. Next log: '+work)
  assert.match(health.headers.get('cache-control'),/private, no-store/)
  browser=await chromium.launch({executablePath:env.CHROME_BIN || path.join(env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),headless:true})
  const context=await browser.newContext({acceptDownloads:true})
  const cookies=async c=>context.addCookies(c.map(v=>({...v,url:site})))
  await cookies(customer)
  assert.equal((await context.request.get(site+route)).status(),403)
  await cookies(admin)
  assert.equal((await context.request.get(site+route.replace(review,crypto.randomUUID()))).status(),404)
  const manifest=await context.request.get(site+route)
  assert.equal(manifest.status(),200)
  const {pages}=await manifest.json()
  assert.equal(pages.length,31)
  assert.equal(pages[7].url,null)
  assert.equal(pages[7].state,'unavailable')
  assert.ok(pages.filter(p=>p.url).every(p=>new URL(p.url).origin===env.A12_URL))
  const anonymousObject=await fetch(env.A12_URL+'/storage/v1/object/raw-private/'+expected[0].object,{headers:{apikey:env.A12_ANON,Authorization:'Bearer '+env.A12_ANON}})
  assert.ok(!anonymousObject.ok)
  console.log('PASS: real password sessions, guest/customer refused, Admin scoped read and actual private Storage signs 30 of 31.')
  const page=await context.newPage()
  // Select the browser download fallback so both files arrive as normal downloads.
  await page.addInitScript(()=>Object.defineProperty(window,'showSaveFilePicker',{value:undefined}))
  await page.goto(site)
  const action=name=>page.getByRole('button',{name,exact:true})
  await action('View page 7').click()
  assert.ok(await action('Download ZIP').isDisabled())
  await action('Previous page').click()
  const feedback=page.getByRole('region',{name:'Book artwork'}).getByRole('alert')
  async function save(button){
    const promise=page.waitForEvent('download');await action(button).click()
    const file=await Promise.race([promise,feedback.waitFor().then(async()=>{throw Error('Download feedback: '+await feedback.textContent())})])
    assert.equal(await file.failure(),null);return {name:file.suggestedFilename(),bytes:fs.readFileSync(await file.path())}
  }
  const single=await save('Download page')
  assert.equal(single.name,expected[6].filename)
  assert.deepEqual(single.bytes,expected[6].bytes)
  await upload(expected[7])
  await action('Refresh artwork').click()
  await page.getByText('31 / 31 ready').waitFor()
  const full=await save('Download ZIP')
  assert.equal(full.name,review /* route's Final id */+'-face-swap-only.zip')
  const archive=path.join(work,'received.zip');fs.writeFileSync(archive,full.bytes)
  const hashes=JSON.parse(execFileSync('python',['-c','import zipfile,hashlib,json,sys; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps([[n,hashlib.sha256(z.read(n)).hexdigest()] for n in z.namelist()]))',archive],{encoding:'utf8'}))
  assert.deepEqual(hashes,expected.map(p=>[p.filename,sha(p.bytes)]))
  console.log('PASS: browser selected a missing page, downloaded an available neighbour, refreshed after recovery, then downloaded ZIP with 31 ordered unique names and byte-matched images.')
  // A removed object cannot be delivered via the old link; a fresh click must
  // re-read the manifest and must not export a partial archive as complete.
  assert.equal((await bucket.remove([expected[7].object])).error,null)
  await action('Download ZIP').click()
  await page.getByRole('alert').filter({hasText:'not ready'}).waitFor()
  assert.ok(await action('Download ZIP').isDisabled())
  await page.getByText('30 / 31 ready').waitFor()
  const expiring=await bucket.createSignedUrl(expected[6].object,1)
  assert.equal(expiring.error,null)
  assert.equal((await fetch(expiring.data.signedUrl)).status,200)
  await delay(2500)
  assert.ok(!(await fetch(expiring.data.signedUrl)).ok,'Expired link must reject')
  const replacement=await save('Download page')
  assert.deepEqual(replacement.bytes,expected[6].bytes)
  console.log('PASS: stale complete-book export refused, expired Storage link refused and single download re-signed.')
  passed=true
}finally{
  if(browser)await browser.close()
  if(host?.child.exitCode===null){const end=once(host.child,'exit');host.child.kill();await end}
  await pg.end()
  if(passed){
    fs.unlinkSync(path.join(work,'node_modules'))
    fs.rmSync(work,{recursive:true,force:true,maxRetries:4})
  }else console.error('Local diagnostic directory:',work)
}
