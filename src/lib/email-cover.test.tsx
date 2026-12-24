import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { render } from '@react-email/render'
import { DeliveryEmail } from '@/components/emails/DeliveryEmail'
import { emailCoverJpeg, prepareBookCovers } from './email-cover'
import { frontPageIndex, personalisedPdf, pdfEmailCover } from './pdf-email-cover'
import { releaseTemplateSnapshot } from './release-template-snapshot'
import { renderEmailTemplatePreview } from './email-template-catalog'

async function source() {
  return sharp({ create: { width: 730, height: 730, channels: 3, background: 'blue' } })
    .extend({ top: 135, left: 135, bottom: 135, right: 135, background: 'red' }).png().toBuffer()
}

test('automatic bleed excludes the outer color, manual retains it and does not add a mark', async () => {
  const input = await source()
  const manual = await emailCoverJpeg(input, 300, 'manual')
  const plain = await sharp(input).resize(300).jpeg({ quality: 82 }).toBuffer()
  assert.deepEqual(manual, plain)
  const auto = await emailCoverJpeg(input, 300, 'bleed')
  const crop = await sharp(auto).extract({ left: 150, top: 10, width: 1, height: 1 }).raw().toBuffer()
  assert.ok(crop[2] > 230 && crop[0] < 30)
  const logo = await sharp(auto).extract({ left: 258, top: 264, width: 30, height: 25 }).removeAlpha().raw().toBuffer()
  assert.ok(logo.some((value, i) => i % 3 === 0 && value > 110))
  const wide = await sharp(input).resize(1000, 500, { fit: 'fill' }).png().toBuffer()
  assert.equal((await sharp(await emailCoverJpeg(wide, 300, 'manual')).metadata()).height, 150)
  await assert.rejects(emailCoverJpeg(wide, 300, 'bleed'))
})

test('paid previews deduplicate by trusted object, exclude foreign sources, preserve individual fallback and order', async t => {
  const old = process.env.SUPABASE_URL
  process.env.SUPABASE_URL = 'https://example.invalid'
  t.after(() => { if (old === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old })
  const bytes = await source()
  const requests = t.mock.method(globalThis, 'fetch', async (url: URL, opts: RequestInit) => {
    assert.equal(opts.redirect, 'error')
    assert.equal(opts.cache, 'no-store')
    if (url.pathname.endsWith('bad')) return new Response('not image')
    if (url.pathname.endsWith('missing')) throw Error('offline')
    return new Response(new Uint8Array(bytes))
  })
  const book = (name: string, key: string) => ({ name, quantity: 2, previewCover: true,
    coverImageUrl: 'https://example.invalid/storage/v1/object/sign/raw-private/' + key + '?token=' + name })
  const items = [book('A','first'),book('B','bad'),book('C','first'),book('D','missing'),
    { ...book('E','original'), previewCover: false },{ ...book('F','external'),coverImageUrl:'https://other.invalid/image' }]
  const batch = await prepareBookCovers(items)
  assert.equal(requests.mock.callCount(),3)
  assert.equal(batch.attachments.length,1)
  assert.equal(batch.books[0].coverImageUrl, 'cid:' + batch.attachments[0].contentId)
  assert.equal(batch.books[2].coverImageUrl,batch.books[0].coverImageUrl)
  assert.equal((await sharp(batch.attachments[0].content).metadata()).width,372)
  for (const index of [1,3,4,5]) assert.deepEqual(batch.books[index],items[index])
  const single = await prepareBookCovers([items[0]])
  assert.equal((await sharp(single.attachments[0].content).metadata()).width,464)
  assert.equal(requests.mock.callCount(),4)
})

test('PDF preview and send match, changed approval requires a new preview, signed fallback survives a recovered renderer', async () => {
  assert.equal(frontPageIndex({ pages: [{page_index:0,role:'final_interior'},{page_index:4,role:'final_front_cover'}] }),4)
  assert.equal(personalisedPdf({customize_snapshot:{edition:'original'}}),false)
  assert.equal(personalisedPdf({customize_snapshot:{source:'christmas-gift'}}),false)
  assert.equal(personalisedPdf({customize_snapshot:{edition:'personalised'}}),true)
  const ref = {path:'demo',job:'book',revision:1,approvedSource:'ai'}
  const before = await pdfEmailCover(ref, source)
  const after = await pdfEmailCover(ref, source, before.stamp)
  assert.ok(before.image && after.image)
  assert.deepEqual(before.image, after.image)
  const url = 'data:image/jpeg;base64,' + before.image.content.toString('base64')
  const ctx = { kind:'pdf' as const,orderId:'demo',edition:'digital' }
  const editor = await releaseTemplateSnapshot({...ctx,coverImageUrl:url})
  assert.equal(editor.fingerprint,(await releaseTemplateSnapshot(ctx)).fingerprint)
  const html = await render(<DeliveryEmail orderId="demo" orderUrl="#order" pdfOnly downloadUrl="#pdf" coverImageUrl={'cid:'+after.image.contentId} />)
  assert.ok(editor.html.includes(url) && html.includes('cid:'+after.image.contentId))
  for (const body of [editor.html,html]) assert.match(body,/border-radius:0 3% 3% 0/)
  for (const change of [{path:'new'}, {approvedSource:'manual'}, {revision:2}, {job:'other'}]) {
    await assert.rejects(pdfEmailCover({...ref,...change},source,before.stamp),/approved cover changed/)
  }
  const fallback = await pdfEmailCover(ref, async()=>Buffer.from('bad'))
  assert.equal(fallback.image,undefined)
  assert.deepEqual(await pdfEmailCover(ref,source,fallback.stamp),fallback)
  const absent = await pdfEmailCover(ref,source,fallback.stamp.replace('.link','.placeholder'))
  assert.equal(absent.fallback,'placeholder')
  assert.equal(absent.image,undefined)
})

test('Email Center pairs the approved demo with its name and keeps Original and gift separate', async () => {
  const options = {sampleCover:'/email-assets/cici-cover-v1.jpg'}
  for (const [family, variant] of [['order-confirmation','default'],['logistics-update','delivered'],['final-delivery','default']]) {
    const html = await renderEmailTemplatePreview(family,variant,options)
    assert.ok(html && html.includes(options.sampleCover))
    assert.match(html,/border-radius:0 3% 3% 0/)
    if (family==='order-confirmation') assert.match(html,/Cici.*Christmas Aurora/)
  }
  for (const id of ['original-basic','christmas-gift-softcover']) {
    const html = await renderEmailTemplatePreview('final-delivery',id,options)
    assert.ok(html && !html.includes(options.sampleCover))
  }
})
