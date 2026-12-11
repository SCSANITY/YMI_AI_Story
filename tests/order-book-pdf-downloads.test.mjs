import assert from 'node:assert/strict'
import test from 'node:test'
import { loadUi, uiNodes, uiText } from './helpers/preview-uiux-harness.mjs'

test('only released, book-scoped files and unambiguous legacy downloads qualify', async () => {
  const revision = '12345678-1234-4234-8234-123456789abc.pdf'
  const row = (id, path, status = 'released') => ({
    job_id: id, final_job_id: 'review-' + id, cart_item_id: 'line-' + id, creation_id: 'creation-' + id,
    order_id: 'order-' + id, pdf_path: path, review_status: status,
  })
  const scoped = id => `orders/order-${id}/final/books/review-${id}/pdf/${revision}`
  const rows = [
    row('a',scoped('a')), row('b',scoped('b')), row('pending',scoped('pending'),'reviewing'),
    row('wrong',scoped('b')), row('worker','jobs/2026/11/01/worker/attempt_001/output/final_book.pdf'),
    row('legacy','orders/order-legacy/final/pdf/final.pdf'), row('ambiguous','orders/order-ambiguous/final/pdf/final.pdf'),
  ]
  const query = { select() { return this }, async in(column,ids) {
    assert.equal(column,'job_id')
    return { data:rows.filter(r=>ids.includes(r.job_id)) }
  } }
  const { loadReleasedFinalPdfAssetsByJobId } = loadUi('src/lib/purchase-state.ts',{
    '@/lib/supabaseAdmin': { supabaseAdmin:{from(table){assert.equal(table,'final_jobs');return query}} },
    '@/lib/final-review-batch-approval': { hasSingleFinalOrderLine:async (o,c)=>o==='order-legacy' && c==='line-legacy' },
  })
  const files = await loadReleasedFinalPdfAssetsByJobId(rows.map(r=>r.job_id))
  assert.deepEqual([...files.keys()],['a','b','worker','legacy'])
  assert.equal(files.get('a').pdfPath,scoped('a'))
})

test('only the upgraded purchase can keep its delivered PDF until Voice release', async () => {
  const file = '12345678-1234-4234-8234-123456789abc.pdf'
  const job = { job_id: 'voice-job', final_job_id: 'voice', upgrade_id: 'paid-upgrade',
    order_id: 'reorder', cart_item_id: 'line', creation_id: 'story', review_status: 'pending' }
  const line = { itemId: 'line', orderId: 'reorder', jobId: job.job_id }
  const proof = { source: { order_id: 'original', creation_id: 'story', cart_item_id: 'original-line', final_job_id: 'old', job_id: 'old-job' }, pdf_path: 'orders/original/final/books/old/pdf/' + file }
  let lookups = 0
  const receipt = {
    select() { return this },
    eq(k,v) {
      assert.equal(v, { upgrade_id: 'paid-upgrade', cart_item_id: 'line', source_package: 'basic', target_package: 'supreme' }[k])
      return this
    },
    not(k,op,v) { assert.deepEqual([k,op,v], ['paid_at','is',null]); return this },
    maybeSingle() { lookups++; return { data: { source_final_id: 'old', proof } } },
  }
  const db = { from(table) {
    if (table === 'final_jobs') return {select() {return this}, in() {return { data: [job] }}}
    assert.equal(table, 'book_upgrades')
    return receipt
  } }
  const { loadReleasedFinalPdfAssetsByJobId: load } = loadUi('src/lib/purchase-state.ts', {
    '@/lib/supabaseAdmin': { supabaseAdmin: db },
    '@/lib/final-review-batch-approval': { hasSingleFinalOrderLine: async (order, item) =>
      order === 'original' && item === 'original-line' },
  })
  assert.equal((await load([job.job_id])).size, 0)
  assert.equal((await load([job.job_id], [{ ...line, itemId: 'sibling' }])).size, 0)
  assert.equal(lookups, 0)
  const asset = (await load([job.job_id], [line])).get(job.job_id)
  assert.equal(asset.pdfPath, proof.pdf_path)
  assert.equal(asset.hardcoverSource, true)
  assert.equal(asset.printReleased, false)
  proof.source.creation_id = 'someone-else'
  assert.equal((await load([job.job_id], [line])).size, 0)
  proof.source.creation_id = 'story'
  proof.pdf_path = 'orders/other/final/books/old/pdf/' + file
  assert.equal((await load([job.job_id], [line])).size, 0)
  proof.pdf_path = 'jobs/2026/11/01/old-job/attempt_001/output/final_book.pdf'
  assert.equal((await load([job.job_id], [line])).get(job.job_id).pdfPath, proof.pdf_path)
  proof.pdf_path = proof.pdf_path.replace('old-job', 'other')
  assert.equal((await load([job.job_id], [line])).size, 0)
  proof.pdf_path = 'orders/original/final/pdf/final.pdf'
  assert.equal((await load([job.job_id], [line])).get(job.job_id).pdfPath, proof.pdf_path)
  proof.source.cart_item_id = 'ambiguous'
  assert.equal((await load([job.job_id], [line])).size, 0)
  const readsBeforeRelease = lookups
  job.review_status = 'released'
  job.pdf_path = 'orders/reorder/final/books/voice/pdf/' + file
  job.proof_revision = 2
  job.prints = [
    {cart_item_id:'line',proof_revision:1,status:'released'},
    {cart_item_id:'line',proof_revision:2,status:'uploaded'},
    {cart_item_id:'sibling',proof_revision:2,status:'released'},
  ]
  const current = (await load([job.job_id], [line])).get(job.job_id)
  assert.deepEqual([...current.releasedLines], ['sibling'])
  assert.equal(current.pdfPath, job.pdf_path)
  assert.equal(current.hardcoverSource, undefined)
  assert.equal(lookups, readsBeforeRelease)
})

test('order items render separate, named download links and omit the action for an unpublished book', () => {
  const { OrderDetailPanels } = loadUi('app/orders/[orderID]/OrderDetailPanels.tsx',{
    '@/components/orders/OrderMaterialsSummary': { OrderMaterialsSummary:()=>null },
    '@/components/OrderCoverImage': { default:()=>null, __esModule:true },
    '@/components/SignatureVoiceEditionNotice': { SignatureVoiceBadge:()=>null, SignatureVoiceEditionNotice:()=>null },
    '@/lib/locale-pricing': { formatMajorCurrencyValue:()=>'$55' },
    '@/lib/signature-voice': { isSignatureVoicePackage:()=>false },
  })
  const items=['Moon','Moon','Ocean'].map((name,i)=>({
    cart_item_id:'line-'+i, template_name:name, quantity:1, final_pdf_url:i<2 ? '/file-'+i : null,
  }))
  const ui=OrderDetailPanels({items, order:{order_id:'order-a'}, t:k=>k==='orderDetail.downloadPdf'?'Download PDF':k})
  const links=uiNodes(ui).filter(n=>n.type==='a')
  assert.deepEqual(links.map(n=>n.props.href),['/file-0','/file-1'])
  assert.ok(links.every(n=>uiText(n).includes('Download PDF') && uiText(n).includes('Moon')))
})
