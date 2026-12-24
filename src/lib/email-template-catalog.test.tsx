import { normalizeEmailEventFilters } from '@/components/admin/sections/emails/types'
import { BOOK_UPGRADE_SUBJECT } from '@/components/emails/BookUpgradeEmail'
import { releaseRenderNote,releaseTemplateSnapshot } from '@/lib/release-template-snapshot'
import * as React from 'react'
import { render } from '@react-email/render'
import { DeliveryEmail } from '@/components/emails/DeliveryEmail'
import { PrintReleasedEmail } from '@/components/emails/PrintReleasedEmail'
import { actionBase,encodeReleaseBody,validatedReleaseNote } from '@/lib/release-mail-body'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  EMAIL_TEMPLATE_CATALOG,
  getEmailTemplateCatalogSummary,
  renderEmailTemplatePreview,
  previewSubject,
} from './email-template-catalog'

test('email catalog has one unique entry for every active outbound family', () => {
  const ids = EMAIL_TEMPLATE_CATALOG.map((template) => template.id)
  const emailKeys = EMAIL_TEMPLATE_CATALOG.map((template) => template.emailKey)

  assert.equal(EMAIL_TEMPLATE_CATALOG.length, 17)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(new Set(emailKeys).size, emailKeys.length)
  assert.doesNotMatch(emailKeys.join(','), /general_inbox_reply/)

  assert.deepEqual(getEmailTemplateCatalogSummary(), {
    total: 17,
    automatic: 11,
    workflow: 3,
    human: 3,
    previewable: 13,
    providerManaged: 3,
  })
})

test('team previews show original discounts, separate the upgrade and use inert admin links', async () => {
  for (const id of ['team-new-order','team-voice-upgrade']) {
    const html = (await renderEmailTemplatePreview(id))?.replaceAll('<!-- -->','') ?? ''
    assert.match(html,/lang="zh-Hant-HK"/)
    assert.match(html,/優惠碼 · STORY30/)
    assert.match(html,/優惠券 · 配送禮券/)
    assert.match(html,/多本優惠/)
    assert.match(html,/HKD 580.00/)
    assert.match(html,/href="#sample-order"/)
    assert.doesNotMatch(html,/\/admin\/orders|\/materials|\/download|private-token/)
    assert.equal(html.includes('HKD 780.00'),id === 'team-voice-upgrade')
    assert.equal(html.includes('本次升級款'),id === 'team-voice-upgrade')
  }
})

test('print approval names the released book and opens its order page', async () => {
  const html = (await renderEmailTemplatePreview('print-released') ?? '').replaceAll('<!-- -->', '')
  assert.match(html, /Your YMI Story Book Is Approved!/)
  assert.match(html, /Hi Sophie,/)
  assert.match(html, /<strong>Sophie(?:'|&#x27;)s Secret Journey Through Eight Plants<\/strong>/)
  assert.match(html, /href="https:\/\/www\.ymistory\.com\/orders\/sample-order"[^>]*>View Your Order &amp; Download PDF<\/a>/)
})

test('every YMI-owned fixed template and variant renders meaningful email HTML', async () => {
  for (const template of EMAIL_TEMPLATE_CATALOG) {
    for (const variant of template.variants) {
      const html = await renderEmailTemplatePreview(template.id, variant.id)
      assert.ok(html, `${template.id}/${variant.id} should render`)
      assert.match(html, /YMI Story|YMI STORY/i, `${template.id}/${variant.id} should be branded`)
      assert.match(html, /<!DOCTYPE html/i, `${template.id}/${variant.id} should be a complete email`)
    }
  }
})

test('provider-owned and freeform families do not render misleading local previews', async () => {
  for (const template of EMAIL_TEMPLATE_CATALOG.filter((entry) => entry.variants.length === 0)) {
    assert.equal(await renderEmailTemplatePreview(template.id), null)
  }
})

test('order confirmation preview demonstrates the personalized title below the cover', async () => {
  const html = await renderEmailTemplatePreview('order-confirmation', 'default', {
    coverImageUrl: 'https://example.test/sophie-cover.webp',
  })
  const cover = html!.slice(html!.indexOf('https://example.test/sophie-cover.webp'), html!.indexOf('Your Order'))
  assert.match(cover, /Sophie(?:'|&#x27;)s Secret Journey Through Eight Plants/)
  assert.doesNotMatch(cover, /Personalized Book Cover/)
})

test('order confirmation variants show eligible materials and only prompt for a missing Voice recording', async () => {
  const orderConfirmation = EMAIL_TEMPLATE_CATALOG.find((entry) => entry.id === 'order-confirmation')
  const cases = [
    ['default', false],
    ['voice-pending', true],
    ['voice-ready', false],
    ['mixed-voice-pending', true],
  ] as const
  assert.ok(cases.every(([id]) => orderConfirmation?.variants.some(variant => variant.id === id)))
  for (const [id, pendingVoice] of cases) {
    const html = await renderEmailTemplatePreview('order-confirmation', id) ?? ''
    const textHtml = html.replaceAll('<!-- -->', '')
    assert.match(textHtml, /You can review your optional dedication message[\s\S]*? on your materials page\./, id)
    assert.doesNotMatch(html, /dedication deadline|deadline for editing|48 hours|\(UTC\)/, id)
    assert.equal(/Please submit your voice recording on the same page so we can finish your Hardcover \+ Voice book\./.test(html), pendingVoice, id)
    assert.equal((html.match(/Review your book materials/g) ?? []).length, 1, id)
    assert.match(html, /href="https:\/\/www\.ymistory\.com\/orders\/sample-order\/materials"[^>]*>Review your book materials<\/a>/)
    assert.doesNotMatch(html, /Missing recordings delay completion/)
    if (id === 'mixed-voice-pending') {
      assert.match(html, /Christmas Aurora/)
      assert.match(html, /Christmas Lantern/)
      assert.match(html, /aurora\.webp/)
      assert.match(html, /lantern\.webp/)
    }
  }
})

test('Final PDF Delivery previews show the right actions for each delivered edition', async () => {
  const delivery = EMAIL_TEMPLATE_CATALOG.find(({ id }) => id === 'final-delivery')
  assert.equal(delivery?.variants.length, 8)
  assert.equal(delivery?.subject, 'Important Order Update: Your YMI Story Preview Is Ready')

  for (const [id, showsOffer] of [['default', true], ['voice', false]] as const) {
    const html = (await renderEmailTemplatePreview('final-delivery', id) ?? '').replaceAll('<!-- -->', '')
    const pdfLink = html.match(/<a[^>]+href="https:\/\/www\.ymistory\.com\/api\/orders\/sample-order\/download"[^>]*>View Your Preview \(PDF\)<\/a>/)?.[0]
    const offerLink = html.match(/<a[^>]+href="#signature-voice-upgrade"[^>]*>Review Voice Upgrade[^<]*<\/a>/)?.[0]
    const reminder = html.indexOf('BEFORE WE PRINT')
    assert.ok(pdfLink && html.indexOf(pdfLink) < reminder, id)
    assert.match(html.replace(/<[^>]+>/g, ''), /reply to this email within 48 hours of receiving it/)
    assert.match(html, /href="https:\/\/www\.ymistory\.com\/orders\/sample-order"[^>]*>Open Your Order Page<\/a>/)
    assert.match(html, /Once printing begins, no further changes can be made to the printed book\./)
    assert.match(html, /<p[^>]*>Order(?:&nbsp;|\u00a0)YMI-2026-0903<\/p>/)
    assert.doesNotMatch(html, /<a[^>]*>YMI-2026-0903<\/a>|buy\.stripe\.com/)
    if (showsOffer) {
      assert.ok(offerLink && html.indexOf(offerLink) > reminder)
      const pdfStyle = pdfLink.match(/style="([^"]+)"/)?.[1]
      assert.ok(pdfStyle?.includes('background-color:#f59e0b'))
      assert.equal(offerLink.match(/style="([^"]+)"/)?.[1], pdfStyle)
      assert.doesNotMatch(html, /Your Voice Recording|\/sample-order\/materials/)
    } else {
      assert.equal(offerLink, undefined)
      assert.match(html, /Thank you for choosing our <strong>Signature Voice Version<\/strong>/)
      assert.match(html, /href="https:\/\/www\.ymistory\.com\/orders\/sample-order\/materials"[^>]*>Update Your Voice Recording &amp; Special Message<\/a>/)
      assert.match(html, /if updates are available/)
      assert.match(html, /href="https:\/\/www\.ymistory\.com\/privacy"[^>]*>Privacy Policy<\/a>/)
      assert.doesNotMatch(html, /EXCLUSIVE LAUNCH OFFER|default voice|within 30 days of collection/i)
    }
  }
})

test('Standard physical defaults agree in Template Library and the Final Review editor', async () => {
  for (const format of ['basic', 'supreme']) {
    const variant = 'original-' + format
    const bookTitle = format === 'basic' ? 'Secret Journey Through Eight Plants' : 'Space Mission'
    const ctx = { standardPhysical: true, edition: format, bookTitle, orderId: 'sample-order',
      upgradeOffer: format === 'basic' ? { title: bookTitle, quantity: 1, amount: 'HK$200' } : undefined }
    const catalog = (await renderEmailTemplatePreview('final-delivery', variant))!
    const editor = await releaseTemplateSnapshot({ ...ctx, kind: 'pdf' })
    for (const html of [catalog, editor.html]) {
      assert.match(html, /BEFORE WE PRINT/)
      assert.match(html.replace(/<[^>]+>/g, ''), /reply to this email within 48 hours/)
      assert.equal((html.match(/72 hours/g) ?? []).length, 1)
      assert.match(html, /sign in using your order email address/)
      assert.doesNotMatch(html, /personalised|dedication|message to be printed/i)
      assert.equal(html.includes('Manage Your Voice Recording'), format === 'supreme')
      if (format === 'supreme') {
        assert.match(html, /short voice sample within 48 hours/)
        assert.match(html, /Privacy Policy/)
        assert.doesNotMatch(html, /special message|submitted both/i)
      } else {
        assert.match(html, /Review Voice Upgrade/)
        assert.match(html, /<strong>A special message button:<\/strong>/)
        assert.doesNotMatch(html, /personal message for them|update your special message/i)
      }
    }
    assert.match(catalog, /href="https:\/\/www\.ymistory\.com\/orders\/sample-order"[^>]*>Open Your Order Page/)
    if (format === 'supreme') assert.match(catalog, /href="https:\/\/www\.ymistory\.com\/orders\/sample-order\/materials"[^>]*>Manage Your Voice Recording/)
    const print = (await renderEmailTemplatePreview('print-released', variant))!
    for (const html of [print, (await releaseTemplateSnapshot({ ...ctx, kind: 'print' })).html]) {
      assert.doesNotMatch(html, /one-of-a-kind/)
      assert.match(html, /Thank you once again for choosing YMI Story as a special gift/)
      assert.ok(html.includes('<strong>' + bookTitle + '</strong>'))
    }
  }
})

test('receipt and delivery previews follow real edition and recording eligibility', async () => {
  const receipt = EMAIL_TEMPLATE_CATALOG.find(template => template.id === 'order-confirmation')!
  for (const variant of receipt.variants) {
    const html = (await renderEmailTemplatePreview(receipt.id, variant.id))!.replaceAll('<!-- -->', '')
    const controls = variant.controls!
    const single = controls.Order === 'Single book'
    const original = controls.Edition === 'Standard'
    const materialLink = controls.Edition !== 'Christmas Gift' && (!single || controls.Format !== 'PDF Only' && (!original || controls.Format === 'Hardcover + Voice'))
    assert.equal(html.includes('Review your book materials'), materialLink, variant.id)
    assert.equal(html.includes('your optional voice recording'), original && materialLink, variant.id)
    assert.equal(html.includes('Please submit your voice recording'), !original && !!controls.Recording && controls.Recording !== 'Received', variant.id)
    const digitalOnly = single && controls.Format === 'PDF Only'
    assert.equal(html.includes('What happens next?'), digitalOnly, variant.id)
    assert.equal(html.includes('Your complete storybooks will arrive <strong>in your inbox</strong> soon as a beautiful PDF.'), digitalOnly, variant.id)
    assert.equal(html.includes('Crafting ('), !digitalOnly, variant.id)
    if (!single) assert.equal(controls.Edition, undefined)
  }
  const delivery = EMAIL_TEMPLATE_CATALOG.find(template => template.id === 'final-delivery')!
  for (const variant of delivery.variants) {
    const format = variant.controls!.Format
    const html = (await renderEmailTemplatePreview(delivery.id, variant.id))!
    if (variant.controls?.Edition === 'Christmas Gift') {
      assert.match(html, /Download your Christmas song/); assert.match(html, /72 hours/)
      assert.equal(html.includes('48 hours'), format === 'Softcover'); continue
    }
    if (format === 'PDF Only') {
      assert.match(html, /href="https:\/\/www\.ymistory\.com\/api\/orders\/sample-order\/download"[^>]*>Download Your Storybook \(PDF\)/)
      assert.match(html, /href="https:\/\/www\.ymistory\.com\/orders\/sample-order"[^>]*>Open Your Order Page/)
      assert.match(html, /href="https:\/\/www\.ymistory\.com\/"[^>]*>Visit our website/)
      assert.match(html, /72 hours/)
      assert.doesNotMatch(html, /BEFORE WE PRINT|before printing|48 hours|personalised storybook/i)
      assert.equal(html.split('Love the story?').length, 2)
    }
    assert.equal(html.includes('#signature-voice-upgrade'), format === 'Hardcover', variant.id)
    assert.equal(html.includes('/sample-order/materials'), format === 'Hardcover + Voice', variant.id)
    assert.equal(previewSubject(delivery, variant.id), format === 'PDF Only'
      ? 'Your book is ready - YMI-2026-0903' : delivery.subject)
    assert.doesNotMatch(html, /buy\.stripe\.com/)
  }
})

test('conversation samples use the real thread subject and only quote the initial support request', async () => {
  for (const family of ['support-reply', 'partnership-reply']) {
    const template = EMAIL_TEMPLATE_CATALOG.find(sample => sample.id === family)!
    assert.match(previewSubject(template, 'default'), /2345-ABCD-EFGH/)
    assert.equal(previewSubject(template, 'follow-up'), 'Re: ' + previewSubject(template, 'default'))
  }
  assert.match((await renderEmailTemplatePreview('support-reply', 'default'))!, /When will my personalized book be ready/)
  assert.doesNotMatch((await renderEmailTemplatePreview('support-reply', 'follow-up'))!, /When will my personalized book be ready/)
})

test('unpaid reminder previews show the three approved messages at their existing stage offsets', async () => {
  const template = EMAIL_TEMPLATE_CATALOG.find((entry) => entry.id === 'unpaid-reminder')
  assert.deepEqual(template?.variants.map((variant) => variant.label), ['30 minutes', '24 hours', '6 days'])
  const examples = [
    { stage: 1, body: /A little adventure with Mia at its heart/, cta: 'Bring Their Story to Life', help: true },
    { stage: 2, body: /As Mia steps into the adventure/, cta: 'Complete My Order', help: false },
    { stage: 3, body: /imagine Mia reaching for the one with their name on it/, cta: 'Make Their Story a Reality', help: true },
  ]
  for (const { stage, body, cta, help } of examples) {
    const html = await renderEmailTemplatePreview('unpaid-reminder', `stage-${stage}`, {
      coverImageUrl: 'https://example.test/mia-cover.webp',
    }) ?? ''
    assert.match(html, /Hi Sophie,/)
    assert.match(html, body)
    assert.match(html, /mia-cover\.webp/)
    assert.match(html, /The Secret Journey Through Eight Plants/)
    assert.match(html, /Personalised · Hardcover/)
    assert.match(html, /With warmth,[\s\S]*The YMI Story Team/)
    assert.match(html, new RegExp(`href="https://www.ymistory.com/checkout\\?orderId=sample-order"[^>]*>${cta}</a>`))
    assert.equal((html.match(/checkout\?orderId=sample-order/g) ?? []).length, 1)
    assert.equal(/reply to this email/i.test(html), help)
    assert.doesNotMatch(html, /reserved copy is ready for printing/)
  }
})

test('confirmed proof body renders changed paragraphs and resolves only the real book actions', async () => {
  const body=(kind:'print'|'pdf', extra?:string)=>encodeReleaseBody({version:1,blocks:[
    {type:'paragraph',content:[{text:'Corrected   second paragraph',marks:['bold']}]},
    {type:'paragraph',content:[{text:'Book order',href:actionBase+'order'}]},
    ...(kind==='pdf'?[{type:'paragraph' as const,content:[{text:'Customer PDF',href:actionBase+'pdf'}]}]:[]),
    ...(extra?[{type:'paragraph' as const,content:[{text:'Edition action',href:extra}]}]:[]),
  ]})
  for(const edition of ['basic','supreme']){
    const action=edition==='basic'?'upgrade':'materials'
    const urls={orderUrl:'https://example.test/orders/a',downloadUrl:'https://example.test/proof/a',
      ...(edition==='basic'?{voiceUpgradeUrl:'https://example.test/upgrade'}:{voiceMaterialsUrl:'https://example.test/materials'})}
    const html=await render(<DeliveryEmail {...urls} personalNote={validatedReleaseNote(body('pdf',actionBase+action),'pdf')}/>)
    assert.match(html,/<strong>Corrected   second paragraph<\/strong>/)
    assert.match(html,/white-space:\s*pre-wrap/)
    for(const url of Object.values(urls))assert.ok(html.includes('href="'+url+'"'))
    assert.doesNotMatch(html,/release-action\.invalid|Thank you for choosing/)
  }
  const print=await render(<PrintReleasedEmail bookTitle="Fixture" orderId="order-a" personalNote={body('print')}/>)
  assert.match(print,/href="[^"]*\/orders\/order-a"/)
  assert.match(print,/Corrected   second paragraph/)
  assert.match(print,/white-space:\s*pre-wrap/)
  assert.throws(()=>validatedReleaseNote(body('pdf','https://untrusted.example'),'pdf'),/only this book/)
  assert.throws(()=>validatedReleaseNote(body('print'),'pdf'),/Keep the order/)
})

test('unmodified proof keeps branded sections; a changed template uses the frozen customer copy',async()=>{
  const ctx={kind:'pdf' as const,firstName:'Mira',edition:'basic',orderId:'controlled-a'}
  const first=await releaseTemplateSnapshot(ctx)
  const note=encodeReleaseBody({version:1,blocks:[{type:'paragraph',content:[{text:'Saved copy'}]}]},first.fingerprint)
  assert.equal(await releaseRenderNote(note,ctx),undefined)
  assert.equal(await releaseRenderNote(note,{...ctx,edition:'supreme'}),note)
  assert.equal(await releaseRenderNote(note,{...ctx,firstName:'Alex'}),note)
  assert.match(first.html,/BEFORE WE PRINT/)
})

test('digital release editor preserves the home action when staff change the body', async () => {
  const ctx = {kind:'pdf' as const, edition:'digital', orderId:'order-123'}
  const snapshot = await releaseTemplateSnapshot(ctx)
  assert.match(snapshot.html, /href="#home"[^>]*>Visit our website/)
  const blocks = ['pdf','order','home'].map(action => ({
    type:'paragraph' as const, content:[{text:action, href:actionBase + action}],
  }))
  const note = validatedReleaseNote(encodeReleaseBody({version:1, blocks}), 'pdf')
  const html = await render(<DeliveryEmail pdfOnly personalNote={note} downloadUrl="https://example.test/book.pdf" orderUrl="https://example.test/orders/123" />)
  for (const href of ['https://example.test/book.pdf','https://example.test/orders/123','https://www.ymistory.com/']) {
    assert.ok(html.includes('href="' + href + '"'))
  }
  assert.doesNotMatch(html, /release-action\.invalid|before printing/i)
})

for (const edition of ['digital','softcover']) {
  test('Christmas ' + edition + ' joint mail contains both downloads and the right print instructions', async () => {
    const html=await render(<DeliveryEmail pdfOnly={edition==='digital'} orderUrl="https://example.test/order"
      downloadUrl="https://example.test/book" songDownloadUrl="https://example.test/song" />)
    for (const path of ['book','song','order']) assert.ok(html.includes('href="https://example.test/'+path+'"'))
    assert.match(html,/72 hours/)
    assert.equal(html.includes('48 hours'),edition==='softcover')
    const preview=await releaseTemplateSnapshot({kind:'pdf',edition,gift:true,orderId:'example'})
    assert.ok(preview.html.includes('href="#song"'))
    assert.ok(preview.html.includes('href="#pdf"'))
    const libraryPreview=await renderEmailTemplatePreview('final-delivery', 'christmas-gift-'+edition)
    assert.ok(libraryPreview?.includes('href="#christmas-song"'))
    assert.ok(libraryPreview?.includes('href="https://www.ymistory.com/api/orders/sample-order/download"'))
  })
}

test('Christmas Gift library renders the real delivery and receipt variants for both editions',async()=>{
  const family=(id:string)=>EMAIL_TEMPLATE_CATALOG.find(t=>t.id===id)!
  for(const format of ['digital','softcover']) {
    const id='christmas-gift-'+format
    const mail=await renderEmailTemplatePreview('final-delivery',id)
    assert.match(mail!,/href="#christmas-song"/)
    assert.equal(mail!.includes('48 hours'),format==='softcover')
    assert.ok(family('order-confirmation').variants.some(v=>v.id===id && v.controls?.Edition==='Christmas Gift'))
    const receipt=await renderEmailTemplatePreview('order-confirmation',id)
    assert.doesNotMatch(receipt!,/Review your book materials/i)
    assert.equal(family('print-released').variants.some(v=>v.id===id),format==='softcover')
  }
})

test('eligible Hardcover previews and delivery use one per-book upgrade link and aligned 48s without quoting a price', async () => {
  for (const standardPhysical of [false, true]) {
    const ctx = { kind: 'pdf' as const, orderId: 'demo', edition: 'basic', standardPhysical,
      upgradeOffer: { title: 'Winter & Spring', quantity: 3, amount: 'USD 76.92' } }
    const preview = await releaseTemplateSnapshot(ctx)
    const sent = await render(<DeliveryEmail {...ctx} orderUrl="#order" downloadUrl="#pdf" voiceUpgradeUrl="#grant" />)
    const catalog = await renderEmailTemplatePreview('final-delivery', standardPhysical ? 'original-basic' : 'default')
    assert.ok(catalog)
    for (const [raw, link] of [[preview.html, '#upgrade'], [sent, '#grant'], [catalog, '#signature-voice-upgrade']]) {
      const html = raw.replaceAll('<!-- -->', '')
      const text = html.replace(/<[^>]+>/g, '')
      assert.match(text, /Your Voice\. Their Story\. A Keepsake to Treasure\./)
      assert.match(html, /<strong>Record &amp; replay:<\/strong>/)
      assert.match(html, /<strong>A special message button:<\/strong>/)
      assert.match(html, /<strong>Press to listen:<\/strong>/)
      assert.match(html, /<strong>Recharge &amp; save:<\/strong>/)
      assert.match(text, /Exclusive Launch Offer at a Special Upgrade Price/)
      assert.match(text, /\[Upgrade to Signature Voice · Special Offer\]/)
      assert.equal((html.match(/>Review Voice Upgrade<\/a>/g) ?? []).length, 1)
      assert.ok(html.match(/<a [^>]*>Review Voice Upgrade<\/a>/)?.[0].includes('href="' + link + '"'))
      assert.equal((html.match(/<span style="[^"]*font-variant-numeric:lining-nums[^"]*">48<\/span>/g) ?? []).length, 2)
      assert.match(text, /This offer is available within your 48-hour preview period\./)
      assert.match(html, /<strong>If you’ve completed your upgrade or are ready for us to print, kindly reply to this email so we can arrange printing as soon as possible\.<\/strong>/)
      assert.match(text, /We look forward to bringing your voice into the stories they’ll treasure\./)
      assert.doesNotMatch(html, /Winter &amp; Spring|3 copies|USD 76\.92|No extra shipping|buy\.stripe|54 hours/)
    }
    const noLink = await render(<DeliveryEmail {...ctx} orderUrl="#order" downloadUrl="#pdf" />)
    assert.doesNotMatch(noLink, /Review Voice Upgrade|A Keepsake to Treasure|Exclusive Launch Offer/)
    assert.doesNotMatch((await releaseTemplateSnapshot({ ...ctx, upgradeOffer: null })).html, /#upgrade|Voice Upgrade/)
  }
})

test('Email Center links the payment event to the matching recording notice for both editions', async () => {
  const template = EMAIL_TEMPLATE_CATALOG.find(t => t.emailKey === 'book_upgrade_confirmed')!
  assert.equal(normalizeEmailEventFilters({ emailKey: template.emailKey }).emailKey, template.emailKey)
  assert.equal(template.triggerMode, 'automatic')
  assert.deepEqual(template.variants.map(v => v.controls?.Edition), ['Personalised', 'Standard'])
  for (const variant of template.variants) {
    const notice = (await renderEmailTemplatePreview(template.id, variant.id))!
    const delivery = (await renderEmailTemplatePreview('final-delivery', variant.id))!
    const title = variant.controls?.Edition === 'Standard' ? 'Secret Journey Through Eight Plants' : 'Sophie&#x27;s Secret Journey Through Eight Plants'
    assert.equal(previewSubject(template, variant.id), BOOK_UPGRADE_SUBJECT)
    assert.ok(notice.includes('<strong>' + title + '</strong>'))
    assert.ok(!delivery.includes('<strong>' + title + '</strong>'))
    assert.doesNotMatch(delivery, /HK\$200/)
    assert.match(delivery, /Review Voice Upgrade/)
    assert.match(notice, /HKD 200.00/)
    assert.match(notice, /href="#upload-recording"/)
    assert.doesNotMatch(notice, /Review Voice Upgrade|buy\.stripe|#grant|#signature-voice-upgrade/)
  }
})

test('multi-book logistics samples match the real event, artwork, subject and plural copy', async () => {
  const template = EMAIL_TEMPLATE_CATALOG.find(t => t.id === 'logistics-update')!
  for (const [event, title] of [
    ['shipped', 'Your Books Are on the Way'],
    ['delivered', 'Your Books Have Arrived'],
    ['tracking-update', 'Your Shipping Details Were Updated'],
  ]) {
    const id = event + '-multi'
    assert.ok(template.variants.some(v => v.id === id))
    assert.equal(previewSubject(template, id), previewSubject(template, event))
    const html = await renderEmailTemplatePreview(template.id, id) ?? ''
    assert.ok(html.includes(title))
    assert.equal((html.match(/class="ym-volume"/g) ?? []).length, 2)
    assert.match(html, /aurora\.webp/)
    assert.match(html, /lantern\.webp/)
    assert.doesNotMatch(html, /PDF Only/)
  }
})

test('mixed receipt keeps book names, per-line fallback and distinct copies without a second cover', async () => {
  const html = await renderEmailTemplatePreview('order-confirmation','shelf-three') ?? ''
  assert.equal((html.match(/class="ym-volume"/g) ?? []).length, 3)
  assert.match(html, /PDF Only/)
  assert.match(html, /cover-placeholder\.png/)
  assert.match(html, /Secret Journey Through Eight Plants/)
  const copies = (await renderEmailTemplatePreview('order-confirmation','christmas-gift-softcover') ?? '').replaceAll('<!-- -->','')
  assert.match(copies, /× 2/)
  assert.match(copies, /Both copies/)
  assert.doesNotMatch(copies, /class="ym-volume"/)
})
