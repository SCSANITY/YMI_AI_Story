import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

test('shared purchase downloads its paid Hardcover revision even after the original book changes', async () => {
  const source = randomUUID(), sourceOrder = randomUUID()
  const book = { order_id: randomUUID(), cart_item_id: randomUUID(), upgrade_id: randomUUID() }
  const metadata = loadUi('src/lib/final-page-metadata.fixture.ts').createFinalV3Metadata(n => (n + 3) % 31)
  const pages = metadata.map((_, i) => ({ page_index: i, approved_output_path:
    'orders/' + sourceOrder + '/final/books/' + source + '/pages/manual/page_' + String(i).padStart(2,'0') + '_' + randomUUID() + '.png' }))
  const receipt = { ...book, paid_at: '2026-12-10', source_package: 'basic', target_package: 'supreme',
    source_final_id: source, source_revision: 1 }
  const rows = {
    book_upgrades: [receipt], final_jobs: [{ final_job_id: source, order_id: sourceOrder, proof_revision: 2 }],
    final_proof_releases: [{ final_job_id: source, revision: 2 }, { final_job_id: source, revision: 1,
      source: { order_id: sourceOrder }, pages, output_assets: { schema_version: 3, asset_layout: 'single-page', pages: metadata } }],
    email_events: [{ order_id: book.order_id, final_job_id: source, status: 'sent', sent_at: '2026-12-09',
      idempotency_key: 'final_delivery:' + source + ':line:' + book.cart_item_id + ':rev:1' }],
  }
  const db = { from(table) {
    let records = rows[table]
    return {
      select() { return this },
      eq(k,v) { records = records.filter(r => r[k] === v); return this },
      not(k,op,v) { assert.equal(op,'is'); records = records.filter(r => r[k] !== v); return this },
      single() { return { data: records[0], error: records.length !== 1 } },
      maybeSingle() { return this.single() },
    }
  } }
  const { hardcoverSummary, hardcoverExportPlan } = loadUi('src/lib/hardcover-source.ts', { '@/lib/supabaseAdmin': { supabaseAdmin: db } })
  assert.equal((await hardcoverSummary(book)).deliveredAt, '2026-12-09')
  const plan = await hardcoverExportPlan(book, 'Winter')
  assert.equal(plan.files.length, 31)
  assert.equal(plan.files[0].storage_path, pages[3].approved_output_path)
  assert.match(plan.archive_name, /Hardcover v1/)
  await assert.rejects(hardcoverExportPlan({ ...book, cart_item_id: randomUUID() }, 'Winter'))
  pages[0].approved_output_path = pages[0].approved_output_path.replace(sourceOrder, book.order_id)
  await assert.rejects(hardcoverExportPlan(book, 'Winter'), /Cannot verify/)
})
