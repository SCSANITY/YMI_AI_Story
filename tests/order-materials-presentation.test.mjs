import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import * as runtime from 'react/jsx-runtime'
import {renderToStaticMarkup} from 'react-dom/server'
import ts from 'typescript'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
const wrap=props=>React.createElement('div',null,props.children)
function loader(intl=Intl) {
 const cache=new Map()
 function load(path) {
  if(cache.has(path))return cache.get(path)
  const mod={exports:{}};cache.set(path,mod.exports)
  const source=readFileSync(new URL('../'+path,import.meta.url),'utf8')
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,{
   module:mod,exports:mod.exports,console,Intl:intl,navigator:{language:'zh-CN'},
   require(name){
    if(name==='lucide-react') return {Feather:wrap,ArrowRight:wrap}
    if(name==='./OrderMaterials.module.css'||name==='./DedicationIntro.module.css')return {}
    if(name==='react')return React
    if(name==='react/jsx-runtime')return runtime
    if(name==='next/link')return function FixtureLink(props){return React.createElement('a',props)}
    if(name==='@react-email/components')return {Hr:'hr',Img:'img',Link:'a',Section:wrap,Text:wrap}
    if(name==='./EmailLayout')return {EmailLayout:wrap,EmailDivider:wrap,SignoffStamp:wrap,emailAsset:()=>'/synthetic.png',emailTheme:{},emailButtons:{}}
    if(name==='./BookCoverCard')return {BookCoverCard:wrap}
    if(name==='./OrderAccessNotice')return {OrderAccessNotice:wrap}
    if(name==='@/lib/locale-pricing')return {formatMajorCurrencyValue:()=>'$89'}
    if(name.startsWith('@/lib/'))return load('src/lib/'+name.slice(6)+'.ts')
    if(name.startsWith('@/components/'))return load('components/'+name.slice(13)+'.tsx')
    throw new Error('Unexpected dependency '+name)
   },
  },{filename:path})
  return mod.exports
 }
 return load
}
const deadline='2026-10-28T00:00:00Z'
const state=(open=true,missing=false)=>({order_id:'synthetic',items:[{
 cart_item_id:'one',child_name:'Alston',package_type:'supreme',can_edit_dedication:open,voice_ready:!missing,
}]})

test('SSR never formats device-local time;client timestamp mounts with a stable placeholder',()=>{
 const Time=loader({DateTimeFormat:class {constructor(){throw new Error('SSR must not resolve device time')}}})('components/orders/MaterialTime.tsx').MaterialTime
 const html=renderToStaticMarkup(React.createElement(Time,{value:deadline}))
 assert.match(html,/Loading local time/);assert.doesNotMatch(html,/Hong Kong|Oct|GMT/)
})

test('summary uses own child names and isolates bidi,with correct missing-recording copy regardless of dedication editability',()=>{
 const Summary=loader()('components/orders/OrderMaterialsSummary.tsx').OrderMaterialsSummary
 const multi=state();multi.items.push({...multi.items[0],cart_item_id:'two',child_name:'Sonia'},{...multi.items[0],cart_item_id:'three'})
 const html=renderToStaticMarkup(React.createElement(Summary,{materials:multi}))
 assert.match(html,/<bdi>Alston<\/bdi>.*and.*<bdi>Sonia<\/bdi>/)
 assert.equal((html.match(/<bdi>Alston<\/bdi>/g)||[]).length,1)
 const missing=state(false,true);missing.items[0].child_name=null
 const late=renderToStaticMarkup(React.createElement(Summary,{materials:missing}))
 assert.doesNotMatch(late,/\(\(|\)\)|\([^)]*\(/)
 assert.match(late,/<bdi>this book<\/bdi>/);assert.match(late,/Please submit your recording/)
 assert.doesNotMatch(late,/deadline|Once submitted, it is final|48 hours/)
})

test('receipt keeps named dedications and one materials link without promising an edit deadline',()=>{
 const Receipt=loader()('components/emails/OrderReceiptEmail.tsx').OrderReceiptEmail
 const render=(names,missing=0)=>renderToStaticMarkup(React.createElement(Receipt,{
  orderId:'synthetic',items:[],total:89,materialNotice:{url:'https://example.test/materials',names,pendingVoice:missing},
 }))
 const html=render(['Alston','Sonia'])
 assert.match(html,/optional dedication message for <bdi>Alston<\/bdi> and <bdi>Sonia<\/bdi> on your materials page/)
 assert.doesNotMatch(html,/voice recording/)
 assert.match(render([]),/optional dedication message on your materials page/)
 const missing=render(['Sonia'],1)
 assert.match(missing,/Please submit your voice recording on the same page so we can finish your Hardcover \+ Voice book\./)
 const missingMultiple=render(['Alston','Sonia'],2)
 assert.match(missingMultiple,/Please submit your voice recordings on the same page so we can finish your Hardcover \+ Voice books\./)
 for(const markup of [html,missing,missingMultiple]) {
  assert.doesNotMatch(markup,/deadline|48 hours|local time|\(UTC\)/)
  assert.equal((markup.match(/href="https:\/\/example\.test\/materials"/g)||[]).length,1)
  assert.match(markup,/Review your book materials<\/a>/)
 }
})

test('shipped summary ignores retained materials and renders no data or update control',()=>{
 const Summary=loader()('components/orders/OrderMaterialsSummary.tsx').OrderMaterialsSummary
 const html=renderToStaticMarkup(React.createElement(Summary,{materials:state(),shipment:{shipped_at:deadline,order_status:'paid'}}))
 assert.match(html,/Your book has shipped/);assert.match(html,/href="\/support"/);assert.doesNotMatch(html,/Alston|Update|deadline|materials/)
})


test('editable dedications name the current child and associate the printing hint and status with the field',()=>{
 const Editor=loader()('components/orders/MaterialMessageEditor.tsx').MaterialMessageEditor
 for(const child_name of ['Mia','樂晴','  ',null]){
  const item={...state(false).items[0],cart_item_id:'sample',child_name,can_edit_dedication:true,dedication:{body:null,revision:1}}
  const html=renderToStaticMarkup(React.createElement(Editor,{item,save:async()=>{},busy:false}))
  assert.match(html,/<h2[^>]+id="dedication-sample-title".*💕.*A Special Message/)
  if(child_name?.trim())assert.ok(html.includes('<bdi>'+child_name+'</bdi>'))
  else assert.doesNotMatch(html,/<bdi>|A Special Message for/)
  assert.match(html,/id="dedication-sample-hint">Write a few heartfelt words, a blessing, or a little note just for them\. We’ll beautifully print it on a special page at the beginning of their book\.<\/p>/)
  assert.match(html,/<textarea[^>]*aria-labelledby="dedication-sample-title"[^>]*aria-describedby="dedication-sample-hint dedication-sample-status"/)
  assert.match(html,/Optional/)
 }
})

test('final saved messages are plain text;empty final messages name the child with no input or typing hints',()=>{
 const Editor=loader()('components/orders/MaterialMessageEditor.tsx').MaterialMessageEditor
 for(const body of ['Saved message\nWith love',null]){
  const item={...state(false).items[0],dedication:{body,revision:1}}
  const html=renderToStaticMarkup(React.createElement(Editor,{item,save:async()=>{},busy:false}))
  assert.doesNotMatch(html,/<textarea|Leave empty|300 characters|window has closed/)
  assert.doesNotMatch(html,/A Special Message|Write a few heartfelt words/)
  if(body)assert.match(html,/Saved message/);else assert.match(html,/No message for <bdi>Alston<\/bdi>/)
 }
})

test('one shipment predicate covers timestamp-only and status-only across all material surfaces',()=>{
 const fn=loader()('src/lib/order-materials-client.ts').isMaterialOrderShipped
 assert.equal(fn({shipped_at:deadline,order_status:'paid'}),true)
 for(const order_status of ['shipped','delivered'])assert.equal(fn({order_status}),true)
 assert.equal(fn({shipped_at:null,order_status:'production'}),false);assert.equal(fn(undefined),false)
 for(const file of ['components/orders/OrderMaterialsSummary.tsx','src/lib/order-materials-server.ts'])
  assert.match(readFileSync(new URL('../'+file,import.meta.url),'utf8'),/isMaterialOrderShipped/)
 for(const file of ['app/orders/[orderID]/OrderDetailPanels.tsx','app/checkout/success/CheckoutSuccessCard.tsx']){
  const source=readFileSync(new URL('../'+file,import.meta.url),'utf8')
  assert.match(source,/shipment=\{order\?\?undefined\}/)
  assert.doesNotMatch(source,/shipped=\{\['shipped','delivered'\]/)
 }
 const Notice=loader()('components/orders/MaterialShippedNotice.tsx').MaterialShippedNotice
 const html=renderToStaticMarkup(React.createElement(Notice));assert.match(html,/href="\/support"/)
})
