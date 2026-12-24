import * as cryptoModule from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import React from 'react'
import {hookHarness, loadUi, uiText} from './helpers/preview-uiux-harness.mjs'
import { readFileSync } from 'node:fs'

const materialHelpers=loadUi('src/lib/order-materials-client.ts',{'@/lib/userAssetsStorage':loadUi('src/lib/userAssetsStorage.ts')})
function mailHarness(skip=false,voiceReady=false,names=['Alston'],originalFormat=null,edition='original') {
  const events=[],sent=[],reads=[],logs=[],fixtureModule={exports:{}}
  const model='a'.repeat(43)
  const env = {RESEND_API_KEY:'synthetic-test-value',NEXT_PUBLIC_SITE_URL:'https://example.test',EMAIL_FROM_ORDERS:'orders@example.test'}
  const globals = {process:{env},URL,URLSearchParams,Buffer}
  const links = loadUi('src/lib/book-upgrade-link.ts',{'server-only':{},'node:crypto':cryptoModule},globals)
  const injections={
    '@/lib/book-upgrade-link':links,
    '@/lib/pdf-delivery-link':loadUi('src/lib/pdf-delivery-link.ts',{},globals),
    '@/lib/order-email-subjects':loadUi('src/lib/order-email-subjects.ts'),
    '@/lib/release-template-snapshot':{releaseRenderNote:async note=>note},
    '@/lib/order-materials':loadUi('src/lib/order-materials.ts',{'@/lib/validators':{},'@/lib/dedication':{}}),
    react:React,'@/lib/order-materials-client':materialHelpers,
    resend:{Resend:class {emails={send:async (value,options)=>{sent.push({...value,options})
      if(env.outcome==='unknown')throw Error('timeout')
      if(env.outcome==='rejected')return {error:{statusCode:422,message:'fixture rejection'}}
      return {data:{id:'synthetic-message'}}}}}},
    '@/components/emails/PrintReleasedEmail':{PRINT_RELEASED_SUBJECT:'Your YMI Story Book Is Approved!',PrintReleasedEmail:()=>null},
    '@/lib/order-materials-server':{
      loadTrustedOrderMaterials:async id=>{reads.push(['read',id]);return {items:names.map((name,index)=>({cart_item_id:'synthetic-line-'+index,child_name:name,...(originalFormat && {edition}),package_type:originalFormat ?? 'supreme',voice_ready:voiceReady,can_submit_voice:true,can_edit_dedication:true}))}},
      issueOrderMaterialLink:async (id,items)=>{reads.push(['issue',id,Array.from(items)]);return `/orders/${id}/materials#token=${model}`},
    },
    '@/lib/locale-pricing':{normalizeCheckoutCurrency:()=> 'USD'},
    '@/lib/emailEvents':{
      prepareEmailEvent:async value=>{events.push(value);return {event:{email_event_id:'synthetic-event'},shouldSend:!skip}},
      markEmailEventSent:async()=>{},markEmailEventFailed:async()=>{},
    },
  }
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/email.tsx',import.meta.url),'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,esModuleInterop:true},
  }).outputText,{
    module:fixtureModule,exports:fixtureModule.exports,
    process:{env},
    console:{info:(...value)=>logs.push(value),error:(...value)=>logs.push(value),warn:(...value)=>logs.push(value)},
    require(name){
      if (Object.hasOwn(injections,name)) return injections[name]
      if (name.startsWith('@/components/emails/')) return new Proxy({},{get:()=>()=>null})
      if (name.startsWith('@/lib/')) return {}
      if (name === 'node:crypto') return cryptoModule
      throw new Error('Unexpected mail dependency:'+name)
    },
  })
  return {api:fixtureModule.exports,events,sent,reads,logs,model,env,links,injections}
}
test('prepare CID once after the event claim, keep customer data out of context, skip duplicates',async()=>{
  for(const skip of [true,false]){
    const h=mailHarness(skip)
    let prepared=0
    h.injections['@/lib/email-cover']={async prepareBookCovers(books){
      prepared++
      assert.equal(h.events.length,1)
      return {books:books.map(b=>({...b,coverImageUrl:'cid:ymi-cover-1'})),
        attachments:[{filename:'book-1.jpg',contentId:'ymi-cover-1',contentType:'image/jpeg',content:Buffer.from('demo-bytes')}]}
    }}
    await h.api.sendOrderConfirmationEmail({...input,items:[{previewCover:true,coverImageUrl:'https://example.invalid/private-demo'}]})
    assert.equal(prepared,skip?0:1)
    assert.equal(h.sent.length,skip?0:1)
    assert.doesNotMatch(JSON.stringify(h.events),/private-demo|demo-bytes|ymi-cover-1/)
    if(!skip){
      assert.equal(h.sent[0].attachments[0].content,Buffer.from('demo-bytes').toString('base64'))
      assert.equal(h.sent[0].react.props.items[0].coverImageUrl,'cid:'+h.sent[0].attachments[0].contentId)
    }
  }
})
test('logistics unknown results stay pending, explicit rejection remains retryable',async()=>{
  for(const outcome of ['write-lost','rejected','unknown']){
    const h=mailHarness()
    let failed=0
    h.injections['@/lib/emailEvents'].markEmailEventSent=async()=>{throw Error('receipt lost')}
    h.injections['@/lib/emailEvents'].markEmailEventFailed=async()=>{failed++}
    h.env.outcome=outcome
    await assert.rejects(h.api.sendLogisticsUpdateEmail({...input,books:[],status:'delivered',statusLabel:'Delivered',logisticsEventId:'logistics-1'}))
    assert.equal(failed,outcome==='rejected'?1:0)
    assert.equal(h.sent.length,1)
    assert.equal(h.events[0].retryFailed,true)
    assert.equal(h.events[0].retryPendingAfterMs,undefined)
  }
})
const input={to:'synthetic@example.test',orderId:'synthetic-order',total:89,items:[]}
test('upgrade confirmation issues one private grant for the upgraded book', async () => {
  const h = mailHarness()
  const idempotencyKey = 'book_upgrade_confirmed:upgrade'
  await h.api.sendClaimedUpgradeNotice({ ...input, itemId:'book-a', bookTitle:'Lantern', amount:'HKD 200.00', idempotencyKey })
  assert.deepEqual(h.reads, [['issue', input.orderId, ['book-a']]])
  assert.equal(h.sent[0].to, input.to)
  assert.equal(h.sent[0].options.idempotencyKey, idempotencyKey)
  assert.equal(h.sent[0].react.props.recordingUrl, 'https://example.test/orders/synthetic-order/materials#token=' + h.model)
  assert.equal(JSON.stringify([h.events,h.logs]).includes(h.model), false)
})
test('claimed print notice reaches the mail provider with its order, recipient and per-book key',async()=>{
  const h=mailHarness()
  const id=await h.api.sendClaimedPrintNotice({...input,firstName:'Alex',bookTitle:'The Lantern Trail',idempotencyKey:'print_released:book-a'})
  assert.equal(id,'synthetic-message')
  const [message]=h.sent
  assert.equal(message.to,input.to)
  assert.equal(message.subject,'Your YMI Story Book Is Approved!')
  assert.equal(message.options.idempotencyKey,'print_released:book-a')
  assert.equal(message.react.props.orderId,input.orderId)
  assert.equal(message.react.props.bookTitle,'The Lantern Trail')
})
test('a skipped confirmation replay does not read materials,issue a grant or send mail',async()=>{
  const h=mailHarness(true);await h.api.sendOrderConfirmationEmail(input)
  assert.equal(h.reads.length,0);assert.equal(h.sent.length,0);assert.equal(h.events.length,1)
})

test('confirmation sender forwards the paired cover title without changing receipt items',async()=>{
  const h=mailHarness()
  const items=[{name:"Alston's Story",quantity:1,unitPrice:39},
    {name:"Sonia's Story",quantity:1,unitPrice:39,coverImageUrl:'https://example.test/sonia.webp'}]
  await h.api.sendOrderConfirmationEmail({...input,items})
  assert.equal(h.sent[0].react.props.items[0].coverImageUrl,undefined)
  assert.equal(h.sent[0].react.props.items[1].name,"Sonia's Story")
  assert.equal(h.sent[0].react.props.items[1].coverImageUrl,'https://example.test/sonia.webp')
  assert.doesNotMatch(JSON.stringify(h.events),/sonia\.webp/)
  assert.equal(h.sent[0].react.props.items,items)
})
test('an actual confirmation resolves fresh materials only after idempotency;raw bearer is delivered but never persisted',async()=>{
  const h=mailHarness();await h.api.sendOrderConfirmationEmail(input)
  assert.deepEqual(h.reads.map(row=>row[0]),['read','issue'])
  assert.equal(h.sent.length,1)
  const notice=h.sent[0].react.props.materialNotice
  assert.deepEqual(Array.from(notice.names),['Alston']);assert.equal(notice.pendingVoice,1);assert.ok(!('deadline' in notice))
  assert.ok(notice.url.endsWith('#token='+h.model))
  assert.ok(!JSON.stringify(h.events).includes(h.model));assert.ok(!JSON.stringify(h.logs).includes(h.model))
})

test('Cart and Checkout keep optional dedication outside their payment path',()=>{
  const cart=readFileSync(new URL('../app/cart/page.tsx',import.meta.url),'utf8')
  const start=cart.slice(cart.indexOf('const handleCheckout'),cart.indexOf('const goToPreview'))
  assert.doesNotMatch(start,/dedication|fetch\(/i)
  assert.match(start,/prepareCheckout\(items\)/)
  const checkout=readFileSync(new URL('../app/checkout/page.tsx',import.meta.url),'utf8')
  assert.doesNotMatch(checkout,/dedicationAcknowledgement|clearDedicationAcknowledgement/)
})
test('postpayment recording uses the existing explicit synthetic-narration consent and selection stays local',()=>{
  const client=readFileSync(new URL('../components/orders/OrderMaterialsClient.tsx',import.meta.url),'utf8')
  const dialog=readFileSync(new URL('../components/personalize/SignatureVoiceDialog.tsx',import.meta.url),'utf8')
  assert.match(client,/personalize.signatureVoiceAuthorization/)
  assert.match(dialog,/!pendingRecording \|\| !authorized \|\| isSaving/)
  const selection=dialog.slice(dialog.indexOf('id="material-voice-file"'),dialog.indexOf('Your file stays'))
  assert.doesNotMatch(selection,/fetch\(|uploadUserAsset\(/)
  assert.match(selection,/onRecordingSelected/)
})

test('materials page reuses the global header,orders entry,cover without an editing deadline',()=>{
  const client=readFileSync(new URL('../components/orders/OrderMaterialsClient.tsx',import.meta.url),'utf8')
  const shell=readFileSync(new URL('../components/AppShell.tsx',import.meta.url),'utf8')
  const mail=readFileSync(new URL('../components/emails/OrderReceiptEmail.tsx',import.meta.url),'utf8')
  assert.match(shell,/showGlobalNav \? <Navbar \/>/)
  assert.doesNotMatch(shell.slice(shell.indexOf('const showGlobalNav'),shell.indexOf('const isHomePage')),/materials|orders/)
  assert.match(client,/href="\/orders"/)
  assert.match(client,/OrderCoverImage src=\{item.book\?\.cover_url\}/)
  assert.doesNotMatch(client,/template_id\.replace/)
  assert.doesNotMatch(client,/MaterialDeadlineNotice|48 hours/)
  assert.doesNotMatch(mail,/formatMaterialTime|dedication deadline|48 hours/)
})

test('a received recording eligible for replacement is not counted as missing in confirmation mail',async()=>{
 const h=mailHarness(false,true);await h.api.sendOrderConfirmationEmail(input)
 assert.equal(h.sent[0].react.props.materialNotice.pendingVoice,0)
})


test('confirmation joins distinct child names without repeating a child in its message notice',async()=>{
 const h=mailHarness(false,true,['Alston','Sonia','Alston']);await h.api.sendOrderConfirmationEmail(input)
 assert.deepEqual(Array.from(h.sent[0].react.props.materialNotice.names),['Alston','Sonia'])
})

test('only an original Voice confirmation gets a scoped optional recording link',async()=>{
  for(const format of ['digital','basic','supreme']) {
    const h=mailHarness(false,false,[''],format)
    await h.api.sendOrderConfirmationEmail(input)
    assert.equal(h.sent[0].react.props.pdfOnly, format === 'digital')
    const notice=h.sent[0].react.props.materialNotice
    assert.equal(h.reads.filter(([action])=>action==='issue').length,format==='supreme'?1:0)
    if(format==='supreme') assert.equal(notice.voiceOnly,true)
    else assert.equal(notice,undefined)
  }
})

test('personalised PDF confirmation sends the receipt without issuing a material grant', async()=>{
  const h=mailHarness(false,false,['Mia'],'digital','personalised')
  await h.api.sendOrderConfirmationEmail(input)
  assert.equal(h.sent.length,1)
  assert.equal(h.sent[0].react.props.pdfOnly,true)
  assert.equal(h.sent[0].react.props.materialNotice,undefined)
  assert.deepEqual(h.reads.map(([action])=>action),['read'])
})

test('an emailed proof opens on a fresh device and Checkout return waits for settlement', async () => {
  const h = mailHarness()
  h.env.BOOK_UPGRADE_LAUNCH_AT = '2020-01-01T00:00:00Z'
  h.env.BOOK_UPGRADE_LINK_SECRET = cryptoModule.randomBytes(32).toString('hex')
  const orderId = cryptoModule.randomUUID(), itemId = cryptoModule.randomUUID(), source = cryptoModule.randomUUID()
  const payload = Buffer.from(JSON.stringify({exp:2000000000})).toString('base64url')
  await h.api.sendOrderDeliveryEmail({ ...input, orderId, itemId, finalJobId:source, proofRevision:2,
    downloadUrl:'https://storage.example.test/pdf?token=x.'+payload+'.x', bookFormat:'basic',
    upgradeOffer:{title:'Lantern',quantity:1,amount:'HK$200'} })
  const href = h.sent[0].react.props.voiceUpgradeUrl
  const back = new URL('/orders/'+orderId+'/upgrade?item='+itemId+'&result=success',href)
  let settled = false, requests = 0
  async function open(url, store) {
    const location = {href:url}
    const page = hookHarness('app/orders/[orderID]/upgrade/UpgradeReview.tsx','UpgradeReview',{
      stubs:{'./UpgradeEntry':{ReviewClock:()=>null}},
      globals:{URL,URLSearchParams,location,
        history:{replaceState(_state,_title,next){location.href=next.href}},
        sessionStorage:{getItem:k=>store.get(k),removeItem:k=>store.delete(k),setItem:(k,v)=>store.set(k,v)},
        async fetch(path,options){
          requests++
          const body = JSON.parse(options.body)
          assert.equal(path,'/api/orders/'+orderId+'/upgrade')
          assert.equal(body.action,'review')
          assert.equal(body.itemId,itemId)
          assert.deepEqual({...h.links.verifyUpgradeLink(orderId,itemId,body.grant)},{source,revision:2})
          return Response.json({status:settled?'paid':'available',title:'Lantern',deliveredAt:new Date().toISOString(),
            quote:{quantity:1,currency:'HKD',totalMinor:20000,unitHkdMinor:20000}})
        }},
    })
    page.render({orderId})
    await new Promise(resolve=>setImmediate(resolve))
    const text = uiText(page.render())
    page.unmount()
    assert.equal(new URL(location.href).hash,'')
    return text
  }
  const first = new Map(), second = new Map()
  assert.match(await open(href,first),/Continue to payment/)
  assert.match(await open(back.href,first),/Confirming your payment/)
  assert.match(await open(back.href,second),/reopen your upgrade link/i)
  assert.equal(requests,2)
  settled = true
  assert.match(await open(href,second),/upgrade is confirmed/i)
  assert.match(await open(back.href,first),/upgrade is confirmed/i)
})
