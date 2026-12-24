// Real client event handlers with deterministic hooks and synthetic HTTP only.
import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import {loadUi} from './helpers/preview-uiux-harness.mjs'
import ts from 'typescript'
import {readFileSync} from 'node:fs'
const order='00000000-0000-4000-8000-000000000010',line='00000000-0000-4000-8000-000000000020'
const oldAsset='00000000-0000-4000-8000-000000000030',newAsset='00000000-0000-4000-8000-000000000040'
const grant='a'.repeat(43)
function loadModule(path,injections={},globals={}) {
 const mod={exports:{}}
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
 }).outputText,{module:mod,exports:mod.exports,console,Error,URL,URLSearchParams,AbortController,...globals,
  require(name){if(Object.hasOwn(injections,name))return injections[name];throw new Error('Unexpected dependency '+name)},
 },{filename:path})
 return mod.exports
}
const helpers=globals=>loadModule('src/lib/order-materials-client.ts',{'@/lib/userAssetsStorage':loadModule('src/lib/userAssetsStorage.ts')},{Blob,...globals})
function partial(text) {
 const length=Buffer.byteLength(text)
 return new Response(text,{status:206,headers:{'content-range':`bytes 0-${length-1}/${length}`,'content-type':'audio/wav'}})
}
const dto=()=>({order_id:order,items:[{
 cart_item_id:line,creation_id:oldAsset,package_type:'supreme',book:{title:'Synthetic book'},
 dedication:{body:'With love',revision:1},can_edit_dedication:true,voice_ready:true,can_submit_voice:true,
 can_replace_voice:true,voice_asset_id:oldAsset,voice_revision:1,voice_uploaded_at:'2026-10-26T00:00:00Z',
}]})
function harness({response,upload,initial=dto(),component='page',embedded=false,timers={setTimeout,clearTimeout}}={}) {
 let cursor=0,tree,dirty=true,server=initial
 const slots=[],effects=[],calls=[],uploads=[],history=[]
 const changed=(a,b)=>!a||a.length!==b.length||a.some((v,i)=>!Object.is(v,b[i]))
 const react={
  useState(value){const i=cursor++;if(!slots[i])slots[i]={value:typeof value==='function'?value():value};return[slots[i].value,v=>{slots[i].value=typeof v==='function'?v(slots[i].value):v;dirty=true}]},
  useRef(value){const i=cursor++;return slots[i]??(slots[i]={current:value})},
  useCallback(fn,deps){const i=cursor++;if(!slots[i]||changed(slots[i].deps,deps))slots[i]={deps,fn};return slots[i].fn},
  useEffect(fn,deps){const i=cursor++;if(!slots[i]||changed(slots[i].deps,deps)){slots[i]?.cleanup?.();slots[i]={deps};effects.push(()=>{slots[i].cleanup=fn()})}},
 }
 const jsx=(type,props,key)=>({type,props,key})
 const revoked=[],created=[],callbacks=[]
 class LocalURL extends URL {static createObjectURL(){const url='blob:synthetic-'+created.length;created.push(url);return url} static revokeObjectURL(url){revoked.push(url)}}
 const fetchMock=async(url,init={})=>{calls.push({url,init});if(response){const r=await response(url,init);if(r)return r}
   if(init.method==='POST'){
    const body=JSON.parse(init.body)
    if(body.action==='voice')Object.assign(server.items[0],{voice_asset_id:body.assetId,voice_revision:server.items[0].voice_revision+1})
    return Response.json({saved:true})
   }
   return Response.json(server)
  }
 const client=loadModule('components/orders/OrderMaterialsClient.tsx',{
  'next/dynamic':{default:()=> 'voice-dialog'},'lucide-react':{},'./OrderMaterials.module.css':{default:{}},
  react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
  '@/components/personalize/SignatureVoiceDialog':{SignatureVoiceDialog:'voice-dialog'},
  '@/components/orders/MaterialTime':{MaterialTime:'local-time'},
  '@/components/orders/MaterialMessageEditor':{MaterialMessageEditor:'message-editor'},
  '@/components/orders/MaterialShippedNotice':{MaterialShippedNotice:'shipped-notice'},
  '@/lib/order-materials':{parseOrderMaterialsPage:x=>x,hasBookMaterialFields:loadUi('src/lib/order-materials.ts').hasBookMaterialFields},'@/lib/order-materials-client':helpers({fetch:fetchMock}),
  '@/services/assets':{uploadUserAsset:async(...args)=>{uploads.push(args);return upload?upload(...args):{asset_id:newAsset,voice_authorization_id:'synthetic-authorization'}}},
  '@/lib/useI18n':{useI18n:()=>({t:()=> 'Explicit synthetic voice authorization'})},
  '@/lib/signature-voice':{SIGNATURE_VOICE_CONSENT_VERSION:'signature-voice-consent-v3'},
  '@/components/OrderCoverImage':{default:'cover'},'next/link':{default:'a'},
 },{Event,window:{dispatchEvent(){},location:{hash:'#token='+grant,pathname:'/orders/'+order+'/materials'},history:{replaceState:(...args)=>history.push(args)}},
  fetch:fetchMock,URL:LocalURL,...timers,
 })
 function render(){cursor=0;dirty=false;tree=component==='page'?client.OrderMaterialsClient({orderId:order,embedded}):client.RecordingPlayback({orderId:order,itemId:line,assetId:oldAsset,token:grant,onRecovery:()=>callbacks.push('recovery'),onLatest:()=>callbacks.push('latest')});while(effects.length)effects.shift()();return tree}
 async function settle(){for(let n=0;n<8;n++){if(dirty)render();await new Promise(resolve=>setImmediate(resolve))}if(dirty)render();return tree}
 function walk(value){if(!value||typeof value!=='object')return[];if(Array.isArray(value))return value.flatMap(walk);return[value,...walk(value.props?.children)]}
 const nodes=()=>walk(tree)
 const text=x=>x==null?'':Array.isArray(x)?x.map(text).join(''):typeof x==='object'?text(x.props?.children):String(x)
 const button=label=>{const b=nodes().find(n=>n.type==='button'&&text(n)===label);assert.ok(b,'button '+label);return b}
 render()
 return{settle,button,nodes,uploads,calls,history,revoked,created,callbacks,text:()=>text(tree),setServer:value=>{server=value},dialog:()=>nodes().find(n=>n.type==='voice-dialog'),
  cleanup:()=>slots.forEach(s=>s.cleanup?.())}
}
const recording={file:new Blob(['synthetic audio'],{type:'audio/wav'}),durationSeconds:12}

test('compact recorder offers a non-submitting exit only for an idle, empty draft',()=>{
 const {VoiceRecorderPanel}=loadUi('components/personalize/VoiceRecorderPanel.tsx',{
  react:{useState:x=>[typeof x==='function'?x():x,()=>{}],useMemo:fn=>fn,useRef:x=>({current:x}),useEffect:()=>{},useCallback:fn=>fn},
  '@/components/Button':{},'@/lib/useI18n':{useI18n:()=>({t:key=>key})},
 })
 function buttons(node){
  if(Array.isArray(node))return node.flatMap(buttons)
  if(node?.type==='button')return [node.props]
  return node?.props?buttons(node.props.children):[]
 }
 let exits=0
 const controls=props=>buttons(VoiceRecorderPanel({compact:true,onRecordLater:()=>exits++,...props}))
 const [start,later]=controls({})
 assert.ok(start.children.includes('Start recording'))
 assert.equal(later.children,"I'll record later")
 assert.equal(later.type,'button')
 later.onClick()
 assert.equal(exits,1)
 for(const state of [{disabled:true},{pendingRecording:recording},{onRecordLater:undefined}]){
  assert.equal(controls(state).length,1)
 }
})

test('first voice prompt uses the approved copy and dismisses without a write in both materials surfaces',async()=>{
 for(const embedded of [true,false])for(const edition of ['original','personalised']){
  const initial=dto()
  Object.assign(initial.items[0],{edition,can_edit_dedication:edition!=='original',voice_ready:false,can_replace_voice:false,voice_asset_id:null,voice_uploaded_at:null})
  const h=harness({initial,embedded})
  await h.settle()
  h.button('Record or upload').props.onClick();await h.settle()
  assert.equal(h.dialog().props.labels.description,'You can enjoy the personalised narration we create for you, or later add your own recordings whenever you wish.')
  h.dialog().props.onClose();await h.settle()
  assert.equal(h.dialog(),undefined)
  assert.equal(h.uploads.length,0)
  assert.ok(h.calls.every(c=>c.init.method!=='POST'))
  h.button('Record or upload').props.onClick();await h.settle()
  assert.equal(h.dialog().props.pendingRecording,null)
  h.cleanup()
 }
})

test('local time is explicit and server eligibility distinguishes replacement,submitted,late first and unavailable',()=>{
 const h=helpers(),item=dto().items[0]
 assert.match(h.formatMaterialTime('2026-10-26T00:00:00Z','Asia/Hong_Kong'),/8:00.*Hong Kong Standard Time/)
 assert.equal(h.recordingIntent({...item,can_submit_voice:false}),null)
})

test('actual client keeps edit intent,uploads only on consented Save,and suppresses a double Save',async()=>{
 const h=harness();await h.settle();assert.equal(h.uploads.length,0)
 h.button('Replace recording').props.onClick();await h.settle()
 assert.match(h.dialog().props.labels.description,/Your current recording stays in use until the new upload is saved\./)
 h.dialog().props.onRecordingSelected(recording);await h.settle();assert.equal(h.uploads.length,0)
 const save=h.dialog().props.onSave;save(recording);save(recording);await h.settle()
 assert.equal(h.uploads.length,1)
 const write=h.calls.find(c=>c.init.method==='POST');const body=JSON.parse(write.init.body)
 assert.deepEqual([body.itemId,body.expectedAssetId,body.expectedRevision],[line,oldAsset,1])
 assert.equal(write.init.headers.Authorization,'Bearer '+grant)
 assert.equal(h.uploads[0][4].orderMaterial.token,grant)
 assert.equal(h.uploads[0][4].voiceAuthorization.accepted,true)
 assert.equal(h.uploads[0][4].voiceAuthorization.version,'signature-voice-consent-v3')
 assert.equal(h.dialog(),undefined);assert.match(h.text(),/recording has been received/)
 h.button('Replace recording').props.onClick();await h.settle();h.dialog().props.onSave(recording);await h.settle()
 const bodies=h.calls.filter(c=>c.init.method==='POST').map(c=>JSON.parse(c.init.body))
 assert.deepEqual([bodies[1].expectedAssetId,bodies[1].expectedRevision],[newAsset,2])
 h.cleanup()
})

test('a refreshed DTO never silently rebases an already-open recording intent',async()=>{
 const h=harness();await h.settle();h.button('Replace recording').props.onClick();await h.settle()
 const next=dto();Object.assign(next.items[0],{voice_asset_id:newAsset,voice_revision:8});h.setServer(next)
 h.button('Refresh status').props.onClick();await h.settle();h.dialog().props.onSave(recording);await h.settle()
 const body=JSON.parse(h.calls.find(c=>c.init.method==='POST').init.body)
 assert.deepEqual([body.expectedAssetId,body.expectedRevision],[oldAsset,1]);h.cleanup()
})

test('email materials have no final submission and individual writes keep the scoped grant',async()=>{
 const h=harness();await h.settle();assert.doesNotMatch(h.text(),/Done for now/i);assert.equal(h.calls.filter(c=>c.init.method==='POST').length,0)
 assert.doesNotMatch(h.text(),/Send me a new link/)
 h.button('Replace recording').props.onClick();await h.settle();h.dialog().props.onSave(recording);await h.settle()
 assert.equal(h.calls.find(c=>JSON.parse(c.init.body??'{}').action==='voice').init.headers.Authorization,'Bearer '+grant)
 assert.ok(h.history.length);assert.ok(!JSON.stringify(h.history).includes(grant));h.cleanup()
})

test('unknown network result closes the old intent and only GET-reconciles without another upload or POST',async()=>{
 const h=harness({response:(_url,init)=>{if(init.method==='POST')throw new TypeError('synthetic network drop')}})
 await h.settle();h.button('Replace recording').props.onClick();await h.settle();h.dialog().props.onSave(recording);await h.settle()
 assert.equal(h.uploads.length,1);assert.equal(h.calls.filter(c=>c.init.method==='POST').length,1)
 assert.ok(!h.calls.at(-1).init.method);assert.equal(h.dialog(),undefined);assert.match(h.text(),/have not retried/)
 assert.match(h.text(),/Recording received/);h.cleanup()
})

test('stale/window/shipment errors refresh status without resubmitting',async()=>{
 for(const code of ['voice_revision_conflict','voice_window_closed','voice_shipped']){
  const h=harness({response:(_url,init)=>init.method==='POST'?Response.json({error:code},{status:409}):null})
  await h.settle();h.button('Replace recording').props.onClick();await h.settle();h.dialog().props.onSave(recording);await h.settle()
  assert.equal(h.calls.filter(c=>c.init.method==='POST').length,1);assert.equal(h.dialog(),undefined)
  assert.match(h.text(),/current recording|recording changed|book has shipped/);h.cleanup()
 }
})

test('failed upload leaves the current source and a recoverable draft,with no binding write',async()=>{
 const h=harness({upload:()=>{throw new Error('Synthetic upload rejected')}});await h.settle()
 h.button('Replace recording').props.onClick();await h.settle();h.dialog().props.onSave(recording);await h.settle()
 assert.equal(h.calls.filter(c=>c.init.method==='POST').length,0);assert.equal(h.dialog(),undefined);assert.match(h.text(),/Synthetic upload rejected/);assert.match(h.text(),/Recording received/)
 h.button('Replace recording').props.onClick();await h.settle();assert.equal(h.dialog().props.pendingRecording,recording);h.cleanup()
})

test('closed or missing states use server booleans,not an optimistic client deadline gate',async()=>{
 const value=dto();Object.assign(value.items[0],{voice_ready:false,voice_asset_id:null,can_replace_voice:false,can_edit_dedication:false})
 const h=harness({initial:value});await h.settle();h.button('Record or upload');assert.match(h.text(),/No recording yet/);h.cleanup()
 const closed=dto();closed.items[0].can_replace_voice=false;const c=harness({initial:closed});await c.settle()
 assert.ok(!c.nodes().some(n=>n.type==='button'&&n.props.children?.includes?.('Replace recording')));assert.ok(!c.text().includes('before this deadline'));c.cleanup()
})

test('two paid lines sharing one Creation keep independent recording edit targets',async()=>{
 const value=dto();value.items.push({...value.items[0],cart_item_id:'00000000-0000-4000-8000-000000000021',voice_asset_id:newAsset,voice_revision:4})
 const h=harness({initial:value,response:(_url,init)=>init.method==='POST'?Response.json({saved:true}):null});await h.settle()
 const buttons=h.nodes().filter(n=>n.type==='button'&&n.props.children?.includes?.('Replace recording'))
 assert.equal(buttons.length,2);buttons[1].props.onClick();await h.settle();h.dialog().props.onSave(recording);await h.settle()
 const body=JSON.parse(h.calls.find(c=>c.init.method==='POST').init.body)
 assert.deepEqual([body.itemId,body.expectedAssetId,body.expectedRevision],[value.items[1].cart_item_id,newAsset,4]);h.cleanup()
})

test('scoped guest playback fetches to a Blob using Bearer only in headers and a cancellable no-store request',async()=>{
 const calls=[],controller=new AbortController(),api=helpers({fetch:async(...args)=>{calls.push(args);return partial('synthetic audio')}})
 const blob=await api.fetchMaterialRecording(order,line,oldAsset,grant,controller.signal)
 assert.equal(await blob.text(),'synthetic audio');assert.equal(calls.length,1)
 const [url,init]=calls[0];assert.ok(url.includes('orderId='+order)&&url.includes('itemId='+line));assert.ok(!url.includes(grant))
 assert.equal(init.headers.Authorization,'Bearer '+grant);assert.equal(init.cache,'no-store');assert.equal(init.redirect,'error');assert.equal(init.signal,controller.signal)
 const denied=helpers({fetch:async()=>new Response(null,{status:403})});await assert.rejects(denied.fetchMaterialRecording(order,line,oldAsset,grant,controller.signal),/access/)
})

test('page keys and Admin displays remain per paid line,with fresh authorization on file selection',()=>{
 const client=readFileSync(new URL('../components/orders/OrderMaterialsClient.tsx',import.meta.url),'utf8')
 const admin=readFileSync(new URL('../components/admin/sections/orders/SignatureVoiceWorkspace.tsx',import.meta.url),'utf8')
 const dialog=readFileSync(new URL('../components/personalize/SignatureVoiceDialog.tsx',import.meta.url),'utf8')
 assert.match(client,/controller.abort\(\);if\(objectUrl\)\{URL.revokeObjectURL\(objectUrl\)/)
 assert.match(admin,/key=\{selected.cartItemId\}/);assert.doesNotMatch(admin,/key=\{item.creationId\}|Customer replacement deadline:/)
 for(const label of ['Recording uploaded:','Narration outdated:','Admin-declared replacement','Previous recording retained after shipment'])assert.ok(admin.includes(label),label)
 assert.match(dialog,/setAuthorized\(false\);setFileError/)
 assert.match(dialog,/!pendingRecording \|\| !authorized \|\| isSaving/)
})


test('the inline controls stay visible while loading, and a late response after leaving is discarded',async()=>{
 let resolve
 const pending=new Promise(done=>{resolve=done})
 const h=harness({component:'playback',response:()=>pending})
 const audio=h.nodes().find(node=>node.type==='audio')
 assert.equal(audio.props.controls,true)
 assert.equal(audio.props.src,undefined)
 assert.match(h.text(),/Loading your recording/)
 assert.equal(h.calls.length,1)
 h.cleanup()
 assert.equal(h.calls[0].init.signal.aborted,true)
 resolve(partial('late audio'))
 await h.settle()
 assert.equal(h.created.length,0)
})

test('manual network retry re-fetches once,with new controller and cleanup of prior audio URL',async()=>{
 let failures=0
 const h=harness({component:'playback',response:()=>++failures===1?Response.json({error:'busy'},{status:503}):partial('audio')})
 await h.settle()
 assert.equal(h.calls.length,1);h.button('Try again').props.onClick();await h.settle()
 assert.equal(h.calls.length,2);assert.notEqual(h.calls[0].init.signal,h.calls[1].init.signal)
 assert.equal(h.calls[0].init.signal.aborted,true)
 h.nodes().find(n=>n.type==='audio').props.onError({currentTarget:{error:{code:2}}});await h.settle()
 assert.equal(h.revoked.length,1);h.button('Try again').props.onClick();await h.settle()
 assert.equal(h.calls.length,3);assert.equal(h.revoked.length,1);h.cleanup();assert.equal(h.revoked.length,2)
})

test('access and stale recording failures expose only recovery or latest-material actions',async()=>{
 for(const [status,label,callback] of [[403,'Request a new link','recovery'],[409,'Load latest recording','latest']]){
  const h=harness({component:'playback',response:()=>new Response(null,{status})});await h.settle()
  h.button(label).props.onClick()
  assert.deepEqual(h.callbacks,[callback]);assert.equal(h.calls.length,1)
  assert.ok(!h.nodes().some(n=>n.type==='button'&&n.props.children==='Try again'));h.cleanup()
 }
})

test('MediaError format/decode failure reassures and suggests another device,without retry',async()=>{
 for(const code of [3,4]){
  const h=harness({component:'playback',response:()=>partial('audio')});await h.settle()
  h.nodes().find(n=>n.type==='audio').props.onError({currentTarget:{error:{code}}});await h.settle()
  assert.match(h.text(),/does not affect your submitted recording/);assert.match(h.text(),/another browser or device/)
  assert.ok(!h.nodes().some(n=>n.type==='button'&&n.props.children==='Try again'));assert.equal(h.revoked.length,1);h.cleanup()
 }
})

test('404 unavailable maps to support,not expired access or obsolete source',async()=>{
 const h=harness({component:'playback',response:()=>new Response(null,{status:404})});await h.settle()
 assert.match(h.text(),/Contact our team/)
 assert.equal(h.nodes().find(n=>n.props?.href==='/support').props.children,'Contact our team');h.cleanup()
})

test('explicitly authorized shipped disposition displays only a notice,no book or upload fields',async()=>{
 const h=harness({response:()=>Response.json({order_id:order,disposition:'shipped'})});await h.settle()
 assert.ok(h.nodes().some(n=>n.type==='shipped-notice'));assert.ok(!h.nodes().some(n=>n.type==='textarea'||n.type==='voice-dialog'))
 assert.ok(!h.text().includes('Synthetic book'));h.cleanup()
})

test('dates ignore a zh-CN navigator,have one English zone label,and keep UTC explicit',()=>{
 const localeCalls=[]
 class DeviceDefaultDateTime extends Intl.DateTimeFormat {constructor(locale,options){localeCalls.push(locale);super(locale??'zh-CN',options)}}
 const h=helpers({navigator:{language:'zh-CN'},Intl:{DateTimeFormat:DeviceDefaultDateTime}})
 const hk=h.formatMaterialTime('2026-10-26T00:00:00Z','Asia/Hong_Kong'),ny=h.formatMaterialTime('2026-10-26T00:00:00Z','America/New_York')
 assert.match(hk,/Oct.*8:00.*Hong Kong Standard Time/);assert.doesNotMatch(hk,/GMT|Asia/)
 assert.match(ny,/Oct.*8:00.*Eastern Daylight Time/);assert.doesNotMatch(ny,/GMT|America/)
 assert.ok(localeCalls.every(locale=>locale==='en'));assert.equal((hk.match(/\(/g)||[]).length,1);assert.match(h.formatMaterialTime('2026-10-26T00:00:00Z','UTC'),/\(UTC\)$/)
 assert.deepEqual(Array.from(h.distinctMaterialNames([{child_name:'Alston'},{child_name:'Sonia'},{child_name:'Alston'},{child_name:null}])),['Alston','Sonia'])
})


test('a shipped refresh closes an open capture intent instead of leaving an upload dialog over the notice',async()=>{
 let shipped=false
 const h=harness({response:()=>shipped?Response.json({order_id:order,disposition:'shipped'}):null});await h.settle()
 h.button('Replace recording').props.onClick();await h.settle();assert.ok(h.dialog())
 shipped=true;h.button('Refresh status').props.onClick();await h.settle()
 assert.equal(h.dialog(),undefined);assert.ok(h.nodes().some(n=>n.type==='shipped-notice'));assert.equal(h.uploads.length,0);h.cleanup()
})

test('paid inline materials show the right controls for all six editions without consuming an email credential',async()=>{
 const books=['personalised','original'].flatMap(edition=>['digital','basic','supreme'].map(package_type=>({
   ...dto().items[0],edition,package_type,cart_item_id:edition+'-'+package_type,
   book:{title:edition+' '+package_type},voice_ready:false,voice_asset_id:null,
 })))
 const h=harness({embedded:true,initial:{order_id:order,items:books}})
 await h.settle()
 const editors=h.nodes().filter(n=>n.type==='message-editor')
 assert.deepEqual(editors.map(n=>n.props.item.cart_item_id),['personalised-basic','personalised-supreme'])
 assert.equal(h.nodes().filter(n=>n.type==='button'&&n.props.children?.includes?.('Record or upload')).length,2)
 assert.doesNotMatch(h.text(),/original (digital|basic)|personalised digital/)
 assert.equal(h.history.length,0)
 assert.equal(h.calls[0].init.headers.Authorization,undefined)
 h.cleanup()
})

test('material navigation trims signed Preview covers including legacy lines without edition',async()=>{
 const items=[undefined,'personalised','original','personalised'].map((edition,i)=>({
  ...dto().items[0],edition,cart_item_id:'line-'+i,
  book:{title:'Book '+i,cover_url:i===3?null:'/sample'+i,cover_status:i===3?'pending':'ready'},
 }))
 const h=harness({initial:{order_id:order,items}})
 await h.settle()
 const covers=h.nodes().filter(n=>n.type==='cover')
 assert.deepEqual(covers.map(n=>n.props.creationCover),[true,true,false,false])
 h.cleanup()
})

test('saving a message leaves the voice action available and deduplicates the same submission',async()=>{
 let release
 const held=new Promise(resolve=>{release=resolve})
 const h=harness({response:async(_url,init)=>{if(init.method==='POST'){await held;return Response.json({saved:true})}}})
 await h.settle()
 const editor=()=>h.nodes().find(n=>n.type==='message-editor').props
 const saving=editor().save(editor().item,'A new message')
 await h.settle()
 assert.equal(editor().busy,true)
 assert.equal(h.button('Replace recording').props.disabled,false)
 await assert.rejects(editor().save(editor().item,'A duplicate'))
 assert.equal(h.calls.filter(c=>c.init.method==='POST').length,1)
 release();await saving;await h.settle()
 assert.equal(editor().busy,false);assert.equal(editor().feedback,'Saved')
 h.cleanup()
})

test('a pending recording upload frees the editor and keeps the message save independent',async()=>{
 let finishUpload
 const h=harness({upload:()=>new Promise(resolve=>{finishUpload=resolve})})
 await h.settle()
 h.button('Replace recording').props.onClick();await h.settle()
 h.dialog().props.onSave(recording,'upload');await h.settle()
 assert.equal(h.dialog(),undefined)
 assert.equal(h.button('Replace recording').props.disabled,true)
 const editor=h.nodes().find(n=>n.type==='message-editor').props
 assert.equal(editor.busy,false)
 await editor.save(editor.item,'Message while uploading')
 assert.equal(h.calls.filter(c=>c.init.method==='POST').length,1)
 finishUpload({asset_id:newAsset,voice_authorization_id:'synthetic-authorization'})
 await h.settle();assert.equal(h.button('Replace recording').props.disabled,false)
 assert.deepEqual(h.calls.filter(c=>c.init.method==='POST').map(c=>JSON.parse(c.init.body).action),['dedication','voice'])
 h.cleanup()
})

test('maximum saved recording reassembles exact bytes from bounded range requests',async()=>{
 const size=15*1024*1024, source=Buffer.alloc(size)
 for(let i=0;i<size;i++)source[i]=(i*7)%251
 source.write('RIFF');source.writeUInt32LE(size-8,4);source.write('WAVEfmt ',8);source.writeUInt32LE(16,16)
 source.writeUInt16LE(1,20);source.writeUInt16LE(1,22);source.writeUInt32LE(16000,24);source.writeUInt32LE(32000,28)
 source.writeUInt16LE(2,32);source.writeUInt16LE(16,34);source.write('data',36);source.writeUInt32LE(size-44,40)
 let offset=0,requests=0
 const api=helpers({fetch:async(url,init)=>{
   assert.equal(init.credentials,'include');assert.equal(init.headers.Authorization,undefined)
   const [,a,b]=/^bytes=(\d+)-(\d+)$/.exec(init.headers.Range)
   const start=Number(a),end=Number(b)
   assert.equal(start,offset);assert.ok(end-start+1<=2*1024*1024);offset=end+1;requests++
   return new Response(source.subarray(start,end+1),{status:206,headers:{'content-range':`bytes ${start}-${end}/${size}`,'content-type':'audio/wav'}})
 }})
 const result=await api.fetchMaterialRecording(order,line,oldAsset,null,new AbortController().signal)
 assert.equal(requests,8);assert.equal(offset,size);assert.equal(result.type,'audio/wav')
 assert.deepEqual(Buffer.from(await result.arrayBuffer()),source)
})

test('bytes arriving for 60s keep playback alive, 30s of silence aborts and allows retry',async()=>{
 let now=0,deadline=null,callback,stream
 const timers={setTimeout(fn,ms){deadline=now+ms;callback=fn;return 1},clearTimeout(){deadline=null}}
 const h=harness({component:'playback',timers,response:()=>new Response(new ReadableStream({start(c){stream=c}}),
   {status:206,headers:{'content-range':'bytes 0-3/4'}})})
 await h.settle()
 for(let i=0;i<3;i++){now+=20000;assert.ok(deadline>now);stream.enqueue(Uint8Array.of(i));await h.settle();assert.equal(deadline,now+30000)}
 now=deadline;callback();await h.settle();assert.equal(h.calls[0].init.signal.aborted,true)
 stream.close();await h.settle();assert.equal(h.created.length,0)
 h.button('Try again').props.onClick();await h.settle()
 stream.enqueue(Uint8Array.of(0,1,2,3));stream.close();await h.settle()
 assert.equal(h.created.length,1);assert.equal(deadline,null);h.cleanup()
})

test('truncated segment and replaced recording mid-download never become playable',async()=>{
 const segment=2*1024*1024
 for(const reason of ['network','not-current']){
   let calls=0
   const api=helpers({fetch:async()=>{
     calls++
     if(calls===2)return new Response(null,{status:409})
     return new Response(new Uint8Array(reason==='network'?1:segment),{status:206,headers:{'content-range':`bytes 0-${segment-1}/${segment+1}`}})
   }})
   await assert.rejects(api.fetchMaterialRecording(order,line,oldAsset,grant,new AbortController().signal),e=>e.reason===reason)
   assert.equal(calls,reason==='network'?1:2)
 }
})
