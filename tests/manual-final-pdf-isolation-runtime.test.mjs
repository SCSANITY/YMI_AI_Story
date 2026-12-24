import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import test from 'node:test'

import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import sharp from 'sharp'
import { address, shippingHarness } from './helpers/shipping-discount-harness.mjs'
import ts from 'typescript'

const projectRoot = fileURLToPath(new URL('../', import.meta.url))
const requirePackage = createRequire(import.meta.url)
const adminRoute = 'app/api/admin/final-jobs/[finalJobId]/'

function makeHarness() {
  const orderId = 'synthetic-order'
  const objects = new Map()
  const rows = { book_song_candidates: [], final_proof_releases: [], order_reminder_schedules: [],
    final_jobs: [],
    jobs: [],
    final_job_pages: [],
    orders: [{ order_id: orderId, email: 'buyer@example.test', first_name: 'Sophie', order_status: 'paid' }],
    cart_items: [],
  }
  const signing = []
  const mail = []
  const confirmations = []
  const writes = []
  const failMail = new Set()
  const error = (message) => ({ data: null, error: { message } })
  const ok = (data) => ({ data, error: null })
  const supabaseAdmin = {
    async rpc(name, args) {
      if (name === 'retire_unpublished_checkout') return ok(null)
      if (name === 'queue_final_purchase_artwork') {
        const job = rows.jobs.find(row=>row.job_id===args.p_job)
        const proof = rows.final_jobs.find(row=>row.job_id===args.p_job)
        assert.equal(rows.final_job_pages.filter(row=>row.final_job_id===proof.final_job_id).length,31)
        if(job.status!=='manual_pending'||job.claim_attempts!==0) return ok('existing')
        job.status='queued'
        writes.push({table:'jobs',patch:{status:'queued'},reservation:true})
        return ok('queued')
      }
      if (name === 'set_order_book_progress') {
        assert.ok(rows.orders.some(order => order.order_id === args.p_order_id))
        return ok('confirmed')
      }
      assert.equal(name, 'publish_final_proof')
      const book = rows.final_jobs.find(row => row.final_job_id === args.p_job)
      if (book.released_at && !book.proof_draft_open) return { error: { code: 'PT409', message: 'already published' } }
      const job = rows.jobs.find(row => row.job_id === book.job_id)
      assert.deepEqual(args.p_pages.map(p => p.approved_output_path), rows.final_job_pages
        .filter(p => p.final_job_id === book.final_job_id).map(p => p.approved_output_path))
      Object.assign(book, { pdf_path: args.p_path, released_at: new Date().toISOString(), email_sent_at: null,
        review_status: 'released', approved_pages: args.p_pages.length, proof_revision: args.p_revision, proof_draft_open: false })
      rows.final_proof_releases.push({ final_job_id: book.final_job_id, revision: args.p_revision, output_assets:args.p_assets, release_note: args.p_note })
      job.output_assets = { ...args.p_assets, bucket: 'raw-private', pdf_path: args.p_path }
      return ok(book.released_at)
    },
    from(table) {
      assert.ok(rows[table], table)
      const filters = []
      let patch
      let inserted
      let limit = Infinity
      let sortKey
      let countRequested = false
      let includeCurrentFinal = false
      function execute(single) {
        const selected = (inserted ?? rows[table]).filter((row) => filters.every((filter) => filter(row)))
        if (sortKey) selected.sort((a, b) => a[sortKey] - b[sortKey])
        const matching = selected.slice(0, limit)
        if (includeCurrentFinal) {
          return ok(matching.map(row => {
            const job = rows.jobs.find(job => job.job_id === row.final_job_id)
            return {
              ...structuredClone(row),
              current_final: job ? { upgrade_id: job.upgrade_id, correction_source: job.input_snapshot?.correction_source } : null,
            }
          }))
        }
        if (patch) {
          for (const row of matching) Object.assign(row, structuredClone(patch))
          if (matching.length > 0) writes.push({ table, patch: structuredClone(patch) })
        }
        return { ...ok(single ? structuredClone(matching[0] ?? null) : structuredClone(matching)), count: countRequested ? matching.length : null }
      }
      const query = {
        select(fields, options) {
          countRequested = options?.count === 'exact'
          includeCurrentFinal = table === 'cart_items' && fields?.includes('current_final:jobs!fk_final_job(upgrade_id,correction_source:input_snapshot->>correction_source)')
          return query
        },
        eq(key, value) { filters.push((row) => row[key] === value); return query },
        setHeader(name, value) { assert.equal(name,'x-proof-revision'); assert.ok(Number(value) >= 1); return query },
        or(predicate) { assert.equal(predicate,'released_at.is.null,proof_draft_open.eq.true')
          filters.push(row => row.released_at == null || row.proof_draft_open); return query },
        neq(key, value) { filters.push((row) => row[key] !== value); return query },
        is(key, value) {
          filters.push(row => {
            const field = key === 'input_snapshot->>correction_source' ? row.input_snapshot?.correction_source : row[key]
            return (field ?? null) === value
          })
          return query
        },
        not(key, operator, value) { assert.equal(operator, 'is'); filters.push((row) => row[key] != value); return query },
        in(key, values) { filters.push((row) => values.includes(row[key])); return query },
        insert(value) {
          const idKey = table === 'jobs' ? 'job_id' : 'final_job_id'
          inserted = [value].flat().map(row => ({[idKey]: randomUUID(), ...(table==='final_jobs' ? {released_at:null,proof_revision:1,proof_draft_open:false} : {}), ...row}))
          rows[table].push(...inserted)
          return query
        },
        async single() { return execute(true) },
        async upsert(value, options) {
          assert.equal(table,'final_job_pages')
          assert.equal(options.ignoreDuplicates,true)
          for (const row of value) if (!rows[table].some(p=>p.final_job_id===row.final_job_id && p.page_index===row.page_index)) {
            rows[table].push({ ...row, final_job_page_id:randomUUID() })
          }
          return ok(null)
        },
        update(value) { patch = value; return query },
        limit(value) { limit = value; return query },
        order(key) { sortKey = key; return query },
        async maybeSingle() { return execute(true) },
        then(resolve, reject) { return Promise.resolve().then(() => execute(false)).then(resolve, reject) },
      }
      return query
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, 'raw-private')
        return {
          async copy(source, target) {
            if (!objects.has(source) || objects.has(target)) return error('missing source or existing target')
            writes.push({ copy: target })
            objects.set(target, Buffer.from(objects.get(source)))
            return ok({})
          },
          async upload(key, bytes, options) {
            assert.equal(options.upsert, false)
            if (objects.has(key)) return error('existing target')
            writes.push({ upload: key })
            objects.set(key, Buffer.from(bytes))
            return ok({})
          },
          async download(key) {
            return objects.has(key) ? ok(new Blob([objects.get(key)])) : error('missing object')
          },
          async createSignedUrl(key, ttl, options) {
            if (!objects.has(key)) return error('missing object')
            const signedUrl = 'https://example.test/signed/' + encodeURIComponent(key)
            signing.push({ key, ttl, options, signedUrl })
            return ok({ signedUrl })
          },
          async remove(keys) {
            for (const key of keys) objects.delete(key)
            writes.push({ remove: keys })
            return ok([])
          },
        }
      },
    },
  }
  const stubs = {
    '@/lib/print-purchase-server': {},
    '@/lib/release-template-snapshot': { releaseTemplateSnapshot: async ({coverImageUrl})=>({html:coverImageUrl,fingerprint:'mock'}) },
    '@/components/emails/EmailLayout': { emailAsset:name=>name },
    '@/components/emails/PrintReleasedEmail': {},
    '@/lib/http-response': { noStoreJson: (body, init) => ({ body, status: init?.status ?? 200 }) },
    '@/lib/supabaseAdmin': { supabaseAdmin },
    '@/lib/adminAuth': { requireAdminCustomer: async () => ({ customer_id: 'synthetic-admin' }) },
    '@/lib/order-production-transition-store': { advanceOrdersToProductionAfterPdfRelease: async () => ({promotedOrderIds: []}) },
    '@/lib/story-config-server': { loadStoryConfigForFinal: async () => ({
      configUrl:'synthetic-config', finalPageIndices:pages.map(p=>p.page_index),
      finalOutputAssets:{schema_version:3,asset_layout:'single-page',pages},
    }) },
    '@/lib/locale-pricing': { normalizeCheckoutCurrency: v => v, convertUsdToCurrency: v => v, fromMinorUnit: v => v / 100, toMinorUnit: v => Math.round(v * 100) },
    '@/lib/email': {
      FINAL_PDF_DELIVERY_LINK_TTL_SECONDS: 259200,
      sendOrderConfirmationEmail: async params => { confirmations.push(params) },
      async sendOrderDeliveryEmail(params) {
        if (failMail.delete(params.finalJobId)) throw new Error('synthetic delivery failure')
        mail.push(params)
        return { skipped: false, event: { status: 'sent', sent_at: new Date().toISOString() } }
      },
    },
    'next/server': { NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) } },
  }
  const modules = new Map()
  function load(repoFile) {
    if (modules.has(repoFile)) return modules.get(repoFile).exports
    const file = path.resolve(projectRoot, repoFile)
    const code = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText
    const mod = { exports: {} }
    modules.set(repoFile, mod)
    const requireLocal = (name) => {
      if (Object.hasOwn(stubs, name)) return stubs[name]
      if (name.startsWith('@/')) return load('src/' + name.slice(2) + '.ts')
      assert.ok(!name.startsWith('.'), 'Unexpected relative runtime import: ' + name)
      return requirePackage(name)
    }
    const loadWithStubs = vm.runInThisContext(
      '(function(require, module, exports, console) { ' + code + '\n})', { filename: file },
    )
    loadWithStubs(requireLocal, mod, mod.exports, { error() {} })
    return mod.exports
  }
  const pages = load('src/lib/final-page-metadata.fixture.ts').createFinalV3Metadata()
  function addBook(finalJobId, edition, png, orderId = rows.orders[0].order_id) {
    const jobId = finalJobId + '-execution'
    const cartItemId = finalJobId + '-line'
    rows.final_jobs.push({
      final_job_id: finalJobId, job_id: jobId, order_id: orderId, cart_item_id: cartItemId,
      review_status: 'pending', status: 'review_pending', released_at: null, email_sent_at: null,
      total_pages: pages.length, pdf_path: null, creations: { templates: { name: 'Story ' + finalJobId } },
    })
    rows.jobs.push({ job_id: jobId, output_assets: { schema_version: 3, asset_layout: 'single-page', pages } })
    rows.cart_items.push({ cart_item_id: cartItemId, order_id: orderId, product_type: 'physical', package_type: edition })
    for (const page of pages) {
      const pageNumber = page.output_order + 1
      const source = 'orders/' + orderId + '/final/pages/manual/page_' + String(pageNumber).padStart(2, '0') + '_' +
        globalThis.crypto.randomUUID() + '.png'
      objects.set(source, png)
      rows.final_job_pages.push({
        final_job_id: finalJobId, final_job_page_id: finalJobId + '-page-' + page.page_index,
        page_index: page.page_index, status: 'pending_review', manual_output_path: source,
      })
    }
  }
  async function route(action, finalJobId, pageIndex, data = {}) {
    return load(adminRoute + action + '/route.ts').POST(
      { json: async () => data }, { params: Promise.resolve({ finalJobId, pageIndex }) },
    )
  }
  return { orderId, rows, objects, signing, mail, confirmations, writes, failMail, addBook, route, load, supabaseAdmin }
}

async function makePng(background) {
  return sharp({ create: { width: 600, height: 600, channels: 3, background } }).png().toBuffer()
}

test('a different approved PDF front requires a fresh preview before any publication; manual JPEG matches the reviewed bytes', async () => {
  const h=makeHarness(), id='demo-book'
  h.addBook(id,'basic',await makePng('#4620cc'))
  h.rows.final_jobs[0].creations.customize_snapshot={edition:'personalised'}
  assert.equal((await h.route('approve-all-pages',id)).status,200)
  const preview=async()=>h.route('mail-preview',id,undefined,{revision:1,kind:'pdf',note:''})
  const first=await preview()
  assert.equal(first.status,200)
  assert.match(first.body.cover,/^data:image\/jpeg;base64,/)
  const page=h.rows.final_job_pages[0]
  const replacement='orders/'+h.orderId+'/final/books/'+id+'/pages/manual/page_01_'+randomUUID()+'.png'
  h.objects.set(replacement,await makePng('#158020'))
  Object.assign(page,{approved_output_path:replacement,approved_source:'manual',manual_output_path:replacement})
  const send=expectedCover=>h.route('release',id,undefined,{expectedCover,releaseMode:'manual'})
  const count=h.writes.length
  const stale=await send(first.body.expectedCover)
  assert.equal(stale.status,409)
  assert.match(stale.body.error,/approved cover changed/)
  assert.equal(h.writes.length,count)
  assert.equal(h.mail.length,0)
  const second=await preview()
  assert.notEqual(first.body.cover,second.body.cover)
  assert.equal((await send(second.body.expectedCover)).status,200)
  assert.equal(h.mail[0].inlineCover.content.toString('base64'),second.body.cover.split(',')[1])
})

async function dominantPdfColors(bytes) {
  const doc = await PDFDocument.load(bytes)
  assert.equal(doc.getPageCount(), 16)
  const colors = await Promise.all(doc.getPages().map(async (page, index) => {
    const images = page.node.Resources().lookup(PDFName.of('XObject'), PDFDict).values()
    const [image] = images
    const jpeg = Buffer.from(doc.context.lookup(image, PDFRawStream).getContents())
    const { width, height } = await sharp(jpeg).metadata()
    function color(left, areaWidth) {
      return sharp(jpeg).extract({ left, top: 0, width: areaWidth, height })
        .resize(1, 1).removeAlpha().raw().toBuffer()
        .then(([r, g, b]) => r > b + 90 && r > g + 90 ? 'red' : b > r + 90 && b > g + 90 ? 'blue' : 'unexpected')
    }
    if (index === 0) return [await color(0, width)]
    const sampleWidth = Math.floor(width / 3)
    return Promise.all([color(0, sampleWidth), color(width - sampleWidth, sampleWidth)])
  }))
  return colors.flat()
}

for (const format of ['digital','softcover']) {
  test('gift ' + format + ' waits for the song, publishes both and retries the same revision', async () => {
    const h = makeHarness(), id = 'gift-' + format
    h.addBook(id,format,await makePng('#036aa1'))
    const snapshot = {source:'christmas-gift',bookType:format}
    Object.assign(h.rows.final_jobs[0].creations,{customize_snapshot:snapshot})
    Object.assign(h.rows.cart_items[0],{product_type:format==='digital'?'ebook':'physical',creations:{customize_snapshot:snapshot}})
    const release = expectedSongPath => h.route('approve-all-release',id,undefined,{releaseMode:'manual',expectedSongPath})
    assert.equal((await release()).status,409)
    assert.equal(h.rows.final_proof_releases.length,0)
    assert.equal(h.mail.length,0)
    const path = 'orders/'+h.orderId+'/final/books/'+id+'/song/1/'+randomUUID()+'.mp3'
    h.objects.set(path,Buffer.from('fixture audio'))
    h.rows.book_song_candidates.push({final_job_id:id,revision:1,storage_path:path})
    assert.equal((await release('previous-selection')).status,409)
    h.failMail.add(id)
    assert.equal((await release(path)).status,200)
    assert.equal(h.rows.final_proof_releases[0].output_assets.gift_song_path,path)
    assert.equal(h.rows.final_jobs[0].email_sent_at,null)
    h.rows.book_song_candidates[0].storage_path = 'different draft'
    h.failMail.delete(id)
    const retry = await h.route('release',id,undefined,{releaseMode:'manual',expectedRevision:1})
    assert.equal(retry.status,200)
    assert.equal(h.rows.final_proof_releases.length,1)
    assert.equal(h.mail.length,1)
    assert.equal(h.mail[0].songDownloadUrl,h.signing.find(s=>s.key===path).signedUrl)
    assert.equal(h.signing.find(s=>s.key===path).ttl,72*3600)
    assert.ok(h.mail[0].downloadUrl)
    assert.equal(h.mail[0].bookFormat,format)
  })
}

test('interleaved Admin approvals of two books release independent, readable PDFs and edition-specific links', async () => {
  const h = makeHarness()
  h.addBook('book-a', 'basic', await makePng('#f62626'))
  h.addBook('book-b', 'supreme', await makePng('#2424f6'))
  assert.equal((await h.route('pages/[pageIndex]/approve', 'book-a', '0')).status, 200)
  assert.equal((await h.route('approve-all-pages', 'book-b')).status, 200)
  const a = await h.route('approve-all-release', 'book-a', undefined, { releaseMode: 'manual' })
  assert.equal(a.status, 200, JSON.stringify(a.body))
  const earlyABuffer = Buffer.from(h.objects.get(a.body.pdfPath))

  h.failMail.add('book-b')
  const b = await h.route('release', 'book-b', undefined, { releaseMode: 'manual' })
  assert.equal(b.status, 200, JSON.stringify(b.body))
  assert.equal(b.body.emailSentAt, null)
  assert.notEqual(a.body.pdfPath, b.body.pdfPath)
  assert.ok(h.objects.get(a.body.pdfPath).equals(earlyABuffer))
  assert.deepEqual(await dominantPdfColors(earlyABuffer), Array(31).fill('red'))
  assert.deepEqual(await dominantPdfColors(h.objects.get(b.body.pdfPath)), Array(31).fill('blue'))

  const writesBeforeRetry = h.writes.filter((entry) => entry.upload || entry.copy).length
  const retried = await h.route('release', 'book-b')
  assert.equal(retried.status, 200, JSON.stringify(retried.body))
  assert.equal(retried.body.alreadyReleased, true)
  assert.equal(retried.body.pdfPath, b.body.pdfPath)
  assert.ok(retried.body.emailSentAt)
  assert.equal((await h.route('release', 'book-a')).status, 200)
  assert.equal((await h.route('approve-all-release', 'book-a')).status, 409)
  assert.equal(h.writes.filter((entry) => entry.upload || entry.copy).length, writesBeforeRetry)
  assert.deepEqual(h.mail.map(({ finalJobId, bookFormat }) => [finalJobId, bookFormat]), [['book-a', 'basic'], ['book-b', 'supreme']])

  for (const message of h.mail) {
    const sign = h.signing.find(({ signedUrl }) => signedUrl === message.downloadUrl)
    const book = h.rows.final_jobs.find(({ final_job_id }) => final_job_id === message.finalJobId)
    const execution = h.rows.jobs.find(({ job_id }) => job_id === book.job_id)
    assert.equal(sign.key, book.pdf_path)
    assert.equal(sign.key, execution.output_assets.pdf_path)
    assert.equal(sign.ttl, 259200)
    assert.match(sign.options.download, /\.pdf$/)
  }

  // Optional local synthetic visual check; normal contract runs never write files.
  if (process.env.YMI_SYNTHETIC_PDF_DIR) {
    writeFileSync(path.join(process.env.YMI_SYNTHETIC_PDF_DIR, 'synthetic-a.pdf'), earlyABuffer)
    writeFileSync(path.join(process.env.YMI_SYNTHETIC_PDF_DIR, 'synthetic-b.pdf'), h.objects.get(b.body.pdfPath))
  }
})

test('shared historical approval or PDF addresses in a multi-book order are held with no modification or send', async () => {
  const h = makeHarness()
  const png = await makePng('#f62626')
  h.addBook('book-a', 'basic', png)
  h.addBook('book-b', 'supreme', png)
  const page = h.rows.final_job_pages[0]
  const oldApproved = 'orders/' + h.orderId + '/final/pages/approved/page_01.png'
  const oldAi = 'orders/' + h.orderId + '/final/pages/ai/attempt_001/page_01.png'
  h.objects.set(oldApproved, png)
  h.objects.set(oldAi, png)
  Object.assign(page, { status: 'approved', manual_output_path: null, ai_output_path: oldAi, approved_output_path: oldApproved, approved_source: 'ai' })

  const approval = await h.route('approve-all-pages', 'book-a')
  assert.equal(approval.status, 409)
  assert.match(approval.body.error, /may be shared/)
  const newRelease = await h.route('release', 'book-a')
  assert.equal(newRelease.status, 409)
  assert.match(newRelease.body.error, /may be shared/)
  assert.equal(h.writes.length, 0)

  const oldPdf = 'orders/' + h.orderId + '/final/pdf/final.pdf'
  const oldBytes = Buffer.from('published-legacy-fixture')
  h.objects.set(oldPdf, oldBytes)
  Object.assign(h.rows.final_jobs[0], { review_status: 'released', released_at: 'previous', pdf_path: oldPdf })
  const legacyRetry = await h.route('release', 'book-a')
  assert.equal(legacyRetry.status, 409)
  assert.match(legacyRetry.body.error, /ownership cannot be verified/)
  assert.equal(h.writes.length, 0)
  assert.equal(h.mail.length, 0)
  assert.ok(h.objects.get(oldPdf).equals(oldBytes))
  assert.ok(h.objects.get(oldApproved).equals(png))
})

test('already approved manual uploads can release once under concurrent requests, and legacy single-book delivery can reuse verified bytes', async () => {
  const h = makeHarness()
  const png = await makePng('#f62626')
  h.addBook('book-a', 'basic', png)
  for (const page of h.rows.final_job_pages) {
    Object.assign(page, { status: 'approved', approved_output_path: page.manual_output_path, approved_source: 'manual' })
  }
  const results = await Promise.all([h.route('release', 'book-a'), h.route('release', 'book-a')])
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409])
  assert.equal(h.mail.length, 1)
  const final = h.rows.final_jobs[0]
  const assets = h.rows.jobs[0].output_assets
  const legacyPdf = 'orders/' + h.orderId + '/final/pdf/final.pdf'
  const bytes = Buffer.from(h.objects.get(final.pdf_path))
  h.objects.set(legacyPdf, bytes)
  Object.assign(final, { pdf_path: legacyPdf, email_sent_at: null })
  assets.pdf_path = legacyPdf

  const storageWrites = h.writes.filter((entry) => entry.upload || entry.copy || entry.remove).length
  const retry = await h.route('release', 'book-a')
  assert.equal(retry.status, 200, JSON.stringify(retry.body))
  assert.equal(retry.body.pdfPath, legacyPdf)
  assert.ok(h.objects.get(legacyPdf).equals(bytes))
  assert.equal(h.writes.filter((entry) => entry.upload || entry.copy || entry.remove).length, storageWrites)
})

test('new proof publishes separately and retries the confirmed note without rebuilding or changing the first PDF', async () => {
  const h = makeHarness()
  h.addBook('revision-book', 'basic', await makePng('#ff0000'))
  const id = 'revision-book'
  await h.route('approve-all-pages', id)
  const first = await h.route('release', id, undefined, { expectedRevision: 1, deliveryNote: 'First note' })
  assert.equal(first.status, 200)
  const bytes = Buffer.from(h.objects.get(first.body.pdfPath))
  const job = h.rows.final_jobs[0]
  job.proof_draft_open = true // SQL fixture separately exercises transactional reopen and the page guard.
  const page = h.rows.final_job_pages[0]
  const corrected = page.approved_output_path.replace(/[0-9a-f-]{36}\.png$/, crypto.randomUUID() + '.png')
  assert.notEqual(corrected, page.approved_output_path)
  h.objects.set(corrected, await makePng('#0000ff'))
  page.approved_output_path = corrected
  assert.equal((await h.route('release', id, undefined, { expectedRevision: 1 })).status, 409)
  h.failMail.add(id)
  const second = await h.route('release', id, undefined, { expectedRevision: 2, deliveryNote: 'We corrected the cover.' })
  assert.equal(second.status, 200, JSON.stringify(second.body))
  assert.equal(second.body.emailSentAt, null)
  assert.notEqual(second.body.pdfPath, first.body.pdfPath)
  const retry = await h.route('release', id, undefined, { expectedRevision: 2, deliveryNote: 'Wrong retry note' })
  assert.equal(retry.status, 200)
  assert.equal(retry.body.pdfPath, second.body.pdfPath)
  assert.ok(retry.body.emailSentAt)
  assert.deepEqual(h.mail.map(x => [x.proofRevision,x.deliveryNote]), [[1,'First note'],[2,'We corrected the cover.']])
  assert.ok(h.objects.get(first.body.pdfPath).equals(bytes))
  assert.equal((await dominantPdfColors(h.objects.get(second.body.pdfPath)))[0], 'blue')
})

test('54 hours starts at confirmed delivery of the current proof and stops for corrections or print', () => {
  const js = ts.transpileModule(readFileSync(path.join(projectRoot,'src/lib/proof-review-clock.ts'),'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS }
  }).outputText
  const output = {}
  vm.runInNewContext(js, { exports: output })
  const start = Date.UTC(2026,10,1)
  const h = 3_600_000
  const job = { released_at: new Date(start - h).toISOString(), email_sent_at: new Date(start).toISOString(), print_status:'pending' }
  assert.match(output.proofReviewLabel(job,start + 48*h), /6h left/)
  assert.match(output.proofReviewLabel(job,start + 54*h), /due now/)
  assert.match(output.proofReviewLabel(job,start + 56*h), /2h overdue/)
  assert.match(output.proofReviewLabel({...job,email_sent_at:null},start + 57*h), /delivery/)
  assert.match(output.proofReviewLabel({...job,proof_draft_open:true},start + 57*h), /Corrections/)
  assert.equal(output.proofReviewLabel({...job,print_status:'released'},start + 57*h),null)
})

for (const format of ['digital', 'basic', 'supreme']) {
  test(`original ${format}: verified artwork, payment replay and manual PDF delivery`, async () => {
    const h = makeHarness()
    const line = randomUUID()
    const job = randomUUID()
    h.addBook(job, format, await makePng('#111111'))
    h.rows.jobs[0].input_snapshot = { original_source_version: 'test-v1' }
    const final = h.rows.final_jobs[0]
    final.cart_item_id = line
    Object.assign(h.rows.orders[0], { order_status: 'unpaid', payment_id: randomUUID() })
    Object.assign(h.rows.cart_items[0], { cart_item_id: line, product_type: format === 'digital' ? 'ebook' : 'physical', status: 'ordered',
      creations: { template_id: 'story', customize_snapshot: { edition: 'original' } } })
    h.rows.final_job_pages.length = 0
    const actualRelease = h.supabaseAdmin.rpc.bind(h.supabaseAdmin)
    const red = await makePng('#ff0000')
    const blue = await makePng('#0000ff')
    const hash = bytes => createHash('sha256').update(bytes).digest('hex')
    const hashes = Array.from({ length: 31 }, (_, i) => hash(i < 4 ? red : blue))
    const source = digest => 'original-editions/' + digest + '.png'
    h.objects.set(source(hash(red)), red)
    let prepared = false
    h.supabaseAdmin.rpc = async (name, args) => {
      if (name !== 'prepare_original_book_final') return actualRelease(name, args)
      assert.equal(args.p_line, line)
      assert.equal(args.p_order, h.orderId)
      if (args.p_verified_hashes) {
        assert.deepEqual(args.p_verified_hashes, hashes)
        for (const page of h.rows.jobs[0].output_assets.pages) {
          const dest = 'orders/' + h.orderId + '/final/books/' + job + '/pages/manual/page_' +
            String(page.page_index).padStart(2, '0') + '_' + line + '.png'
          assert.equal(hash(h.objects.get(dest)), hashes[page.page_index])
          const digital = format === 'digital'
          h.rows.final_job_pages.push({ final_job_id: job, final_job_page_id: randomUUID(), page_index: page.page_index,
            status: digital ? 'approved' : 'pending_review', approved_source: digital ? 'manual' : null,
            manual_output_path: dest, approved_output_path: digital ? dest : null })
        }
        prepared = true
      }
      return { data: { prepared, finalJobId: job, hashes }, error: null }
    }
    const prepare = () => h.load('src/lib/orderFulfillment.ts').finalizeOrderPayment({
      orderId: h.orderId, customerId: 'customer', email: 'customer@example.test', provider:'stripe', amount: 12,
    })
    await assert.rejects(prepare(), /missing at page/)
    h.objects.set(source(hash(blue)), red)
    await assert.rejects(prepare(), /digest mismatch/)
    assert.equal(h.rows.final_job_pages.length, 0)
    assert.equal(h.mail.length, 0)
    h.objects.set(source(hash(blue)), blue)
    assert.equal((await prepare()).status, 'paid')
    assert.equal(h.rows.final_job_pages.length, 31)
    assert.equal(h.mail.length, 0)
    const writes = h.writes.filter(entry => entry.upload).length
    assert.equal((await prepare()).status, 'paid')
    assert.equal(h.writes.filter(entry => entry.upload).length, writes)
    assert.equal((await h.route('release', job, undefined, { releaseMode: 'job_auto' })).status, 409)
    assert.equal(h.writes.filter(entry => entry.upload).length, writes)
    if (format !== 'digital') {
      assert.notEqual((await h.route('release', job)).status, 200)
      assert.equal(h.mail.length, 0)
      assert.equal((await h.route('approve-all-pages', job)).status, 200)
    }
    const released = await h.route('release', job, undefined, { releaseMode: 'manual' })
    assert.equal(released.status, 200, JSON.stringify(released.body))
    const pdf = h.objects.get(released.body.pdfPath)
    assert.equal((await PDFDocument.load(pdf)).getPageCount(), 16)
    assert.deepEqual(await dominantPdfColors(pdf), hashes.map(digest => digest === hash(red) ? 'red' : 'blue'))
    assert.equal(h.mail.length, 1)
    assert.equal(h.mail[0].finalJobId, job)
    assert.equal(h.mail[0].bookFormat, format)
    assert.equal(h.mail[0].standardPhysical, format !== 'digital')
    assert.equal((await h.route('release', job)).body.alreadyReleased, true)
    assert.equal(h.mail.length, 1)
  })
}

test('Christmas gift payment replay creates one Final for any number of copies and requests no customer materials', async t => {
  const previous = process.env.FINAL_ARTWORK_GIFT_ENABLED
  t.after(() => { if (previous === undefined) delete process.env.FINAL_ARTWORK_GIFT_ENABLED
    else process.env.FINAL_ARTWORK_GIFT_ENABLED = previous })
  for (const [format, quantity, language, displayed] of [
    ['softcover',3,'de','German'], ['digital',1,'fr','French'], ['softcover',1,'zh-Hans','Simplified Chinese'],
    ['digital',1,'es','Spanish'], ['softcover',1,'zh-Hant','Traditional Chinese'], ['digital',1,'en','English'],
  ]) {
    const h = makeHarness()
    h.rows.templates = [{ template_id: 'Christmasboy_story', default_config_path: 'synthetic' }]
    Object.assign(h.rows.orders[0], { order_status: 'unpaid', payment_id: randomUUID() })
    h.rows.cart_items.push({
      cart_item_id: randomUUID(), order_id: h.orderId, creation_id: randomUUID(), final_job_id: null,
      product_type: format === 'digital' ? 'ebook' : 'physical', package_type: format,
      status: 'ordered', quantity, price_at_purchase: 10,
      creations: { template_id: 'Christmasboy_story', customize_snapshot: {
        source: 'christmas-gift', bookType: format, storagePath: 'synthetic/child.png', textOverrides:{language},
      } },
    })
    const fulfill = h.load('src/lib/orderFulfillment.ts').finalizeOrderPayment
    const source = { attempt_id: randomUUID(), face_asset_id: randomUUID(), face_source_path: 'raw-private/synthetic/bound.png' }
    const eligible = language === 'de' || language === 'fr'
    const lookup = eligible || language === 'es'
    process.env.FINAL_ARTWORK_GIFT_ENABLED = lookup ? '1' : '0'
    const rpc = h.supabaseAdmin.rpc.bind(h.supabaseAdmin)
    let lookups = 0
    h.supabaseAdmin.rpc = async (name,args) => {
      if(name !== 'paid_gift_artwork_source') return rpc(name,args)
      const item = h.rows.cart_items[0]
      assert.deepEqual(args,{p_order:h.orderId,p_line:item.cart_item_id,p_creation:item.creation_id,p_template:'Christmasboy_story'})
      lookups++
      return { data: eligible ? source : null, error: null }
    }
    const unit=format==='softcover'?19900:7500
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await fulfill({ orderId: h.orderId, customerId: 'customer', email: 'buyer@example.test',
        provider: 'stripe', amount: quantity * unit / 100, currency:'HKD',
        shippingRateSnapshot:{bookLanguage:language,currency:'HKD',unit,quantity,shippingDueNow:0,total:unit*quantity} })
      assert.equal(result.hasBookMaterials, false)
      assert.equal(result.status, 'paid')
      assert.equal(h.confirmations.at(-1).items[0].unitPrice,unit/100)
      assert.equal(h.confirmations.at(-1).total,quantity*unit/100)
    }
    assert.equal(h.rows.final_jobs.length, 1)
    assert.equal(h.rows.jobs[0].story_language, displayed)
    assert.equal(h.rows.jobs[0].input_snapshot.text_overrides.language, displayed)
    assert.equal(h.rows.final_jobs[0].pdf_only, format === 'digital')
    assert.equal(h.rows.final_job_pages.length, 31)
    assert.equal(h.rows.cart_items[0].quantity, quantity)
    assert.equal(lookups,lookup ? 1 : 0)
    assert.equal(h.rows.jobs.length,1)
    assert.equal(h.rows.jobs[0].status,eligible ? 'queued' : 'manual_pending')
    const snapshot=h.rows.jobs[0].input_snapshot
    assert.equal(snapshot.final_artwork_mode,eligible ? 'book_song_v1' : undefined)
    assert.equal(snapshot.purchased_preview,undefined)
    if(eligible) {
      assert.deepEqual(snapshot.gift_purchase,{attempt_id:source.attempt_id,face_asset_id:source.face_asset_id})
      assert.equal(snapshot.face_source_path,source.face_source_path)
    }
  }
})

test('paid personalised PDF and physical lines sharing a Creation get format-correct Finals on payment and replay', async () => {
  const h=makeHarness()
  const creation=randomUUID()
  const oldJob=randomUUID()
  h.rows.templates=[{template_id:'story',default_config_path:'synthetic'}]
  // A previously purchased digital Final must not be used for a new physical copy.
  h.rows.final_jobs.push({final_job_id:randomUUID(),creation_id:creation,job_id:oldJob,pdf_only:true,review_status:'released'})
  h.rows.jobs.push({job_id:oldJob,creation_id:creation,job_type:'final',selected_book_type:'Cloud Explorer'})
  Object.assign(h.rows.orders[0],{order_status:'unpaid',payment_id:randomUUID()})
  for(const format of ['digital','basic']) h.rows.cart_items.push({
    cart_item_id:randomUUID(),order_id:h.orderId,creation_id:creation,final_job_id:null,
    product_type:format==='digital'?'ebook':'physical',package_type:format,status:'ordered',quantity:1,price_at_purchase:10,
    creations:{template_id:'story',customize_snapshot:{bookType:'basic',storagePath:'synthetic/face.png'}},
  })
  // Carry the exact checkout line identities and charged total into fulfillment.
  const purchasedPreview = randomUUID()
  const frozenCover = 'synthetic/purchased-cover.png'
  for (const line of h.rows.cart_items) {
    line.final_preview_purchase_sources = {
      creation_id: creation, template_id: 'story', preview_job_id: purchasedPreview,
      face_source_path: 'raw-private/synthetic/purchased-face.png', cover_path: frozenCover,
    }
  }
  const checkout = shippingHarness({ pdfOffers: 'story@17' })
  checkout.order.order_id = h.orderId
  checkout.tables.cart_items.splice(0, checkout.tables.cart_items.length, ...h.rows.cart_items.map(line => ({
    ...line, creations: { ...line.creations, preview_job_id: 'purchased-preview' },
    owner_type: 'customer', customer_id: 'test-customer', package_price_version: line.package_type === 'digital' ? 17 : 1,
  })))
  const { quote } = await (await checkout.paymentQuote()).json()
  assert.equal(quote.totalMinor, 3000)
  const session = await checkout.checkout('USD', 'standard', address, quote.totalMinor)
  assert.equal(session.status, 200)
  const charged = checkout.stripeSessions.get((await session.json()).sessionId)
  assert.equal(charged.amount_total, quote.totalMinor)
  const pay=()=>h.load('src/lib/orderFulfillment.ts').finalizeOrderPayment({
    orderId:h.orderId,customerId:'customer',email:'buyer@example.test',provider:'stripe',amount:charged.amount_total / 100,
  })
  await pay()
  for (const line of h.rows.cart_items) line.final_preview_purchase_sources = null
  await pay()
  assert.equal(h.rows.jobs.length,3)
  assert.equal(h.rows.final_jobs.length,3)
  for(const [index,item] of h.rows.cart_items.entries()) {
    const job=h.rows.jobs.find(j=>j.job_id===item.final_job_id)
    assert.equal(job.cart_item_id,item.cart_item_id)
    assert.equal(job.selected_book_type,index===0?'Cloud Explorer':'Classic')
    assert.equal(job.input_snapshot.face_source_path,'raw-private/synthetic/purchased-face.png')
    assert.deepEqual(job.input_snapshot.purchased_preview, {
      job_id: purchasedPreview, bucket: 'raw-private', cover_path: frozenCover,
    })
    assert.equal(job.input_snapshot.text_overrides.book_type,item.package_type)
    const review=h.rows.final_jobs.find(f=>f.job_id===job.job_id)
    assert.equal(review.pdf_only,index===0)
    const pages=h.rows.final_job_pages.filter(p=>p.final_job_id===review.final_job_id)
    assert.equal(pages.length,31)
    assert.ok(pages.every(p=>p.status==='manual_pending' && !p.approved_output_path))
  }
  assert.equal(h.mail.length,0)
  const digital=h.rows.final_jobs.find(f=>f.order_id===h.orderId && f.pdf_only)
  const id=digital.final_job_id
  assert.notEqual((await h.route('release',id)).status,200)
  const png=await makePng('#0000ff')
  for (const page of h.rows.final_job_pages.filter(p=>p.final_job_id===id)) {
    const key='orders/'+h.orderId+'/final/books/'+id+'/pages/manual/page_'+String(page.page_index).padStart(2,'0')+'_'+randomUUID()+'.png'
    h.objects.set(key,png)
    page.manual_output_path=key
    page.status='pending_review'
  }
  assert.equal((await h.route('approve-all-pages',id)).status,200)
  const result=await h.route('release',id,undefined,{releaseMode:'manual'})
  assert.equal(result.status,200,JSON.stringify(result.body))
  assert.equal((await PDFDocument.load(h.objects.get(result.body.pdfPath))).getPageCount(),16)
  assert.equal((await h.route('release',id)).body.alreadyReleased,true)
  assert.deepEqual(h.mail.map(m=>[m.finalJobId,m.bookFormat]),[[id,'digital']])
})


test('new purchases honour the artwork switch and replays finish the frozen workflow after a switch change', async t => {
  const keys = ['FINAL_ARTWORK_PURCHASE_ENABLED', 'SUPABASE_URL', 'FINAL_PRODUCTION_MODE']
  const original = keys.map(key => process.env[key])
  t.after(() => keys.forEach((key, i) => {
    if (original[i] === undefined) delete process.env[key]
    else process.env[key] = original[i]
  }))
  process.env.FINAL_PRODUCTION_MODE = 'manual'
  for (const [format, host, enabled, eligible, cover = 'synthetic/cover.png'] of [
    ['basic','localhost','1',true], ['digital','example.test','1',true],
    ['supreme','example.test','1',true], ['basic','example.test','0',false],
    ['digital','example.test','1',true,null],
  ]) {
    process.env.FINAL_ARTWORK_PURCHASE_ENABLED = enabled
    process.env.SUPABASE_URL = 'https://' + host
    const h = makeHarness()
    const id = randomUUID()
    const purchased = { creation_id:id, template_id:'story', preview_job_id:randomUUID(),
      face_source_path:'raw-private/synthetic/portrait.png', cover_path:cover }
    h.rows.templates = [{template_id:'story', default_config_path:'synthetic'}]
    Object.assign(h.rows.orders[0], {order_status:'unpaid', payment_id:randomUUID()})
    h.rows.cart_items.push({cart_item_id:randomUUID(), order_id:h.orderId, creation_id:id, final_job_id:null,
      status:'ordered', product_type:format==='digital'?'ebook':'physical', package_type:format, quantity:1,
      price_at_purchase:10, creations:{template_id:'story', customize_snapshot:{bookType:format}},
      final_preview_purchase_sources:purchased})
    const from = h.supabaseAdmin.from.bind(h.supabaseAdmin)
    let interrupt = true
    h.supabaseAdmin.from = table => {
      const query = from(table)
      if (table==='final_job_pages' && interrupt) query.upsert = async () => {
        interrupt = false
        return {error:{message:'interrupted fixture'}}
      }
      return query
    }
    const pay = () => h.load('src/lib/orderFulfillment.ts').finalizeOrderPayment({
      orderId:h.orderId, customerId:'customer', email:'buyer@example.test', provider:'stripe', amount:10,
    })
    await assert.rejects(pay, /interrupted fixture/)
    const job = h.rows.jobs[0]
    assert.equal(job.status,'manual_pending')
    assert.equal(h.rows.final_job_pages.length,0)
    if(eligible && format!=='digital'){
      const rpc=h.supabaseAdmin.rpc
      for(const response of [{error:{message:'timeout'}},{data:null},{data:'invalid'}]){
        h.supabaseAdmin.rpc=async(name,args)=>name==='queue_final_purchase_artwork'?response:rpc(name,args)
        await assert.rejects(pay,/Failed to reserve/)
        assert.equal(job.status,'manual_pending')
      }
      h.supabaseAdmin.rpc=rpc
    }
    process.env.FINAL_ARTWORK_PURCHASE_ENABLED = enabled === '1' ? '0' : '1'
    await pay()
    assert.equal(job.input_snapshot.final_artwork_mode,eligible?'purchased_preview_v1':undefined)
    assert.equal(job.input_snapshot.interior_artwork,format==='supreme'?'voice-final':'final')
    assert.equal(job.status,eligible?'queued':'manual_pending')
    assert.equal(job.input_snapshot.face_source_path,purchased.face_source_path)
    assert.equal(job.input_snapshot.purchased_preview.cover_path,purchased.cover_path)
    assert.equal(job.output_assets.pages.length,31)
    assert.equal(h.rows.final_job_pages.length,31)
    assert(h.rows.final_job_pages.every(page => page.status==='manual_pending'))
    await pay()
    if (eligible) Object.assign(job,{status:'manual_pending',claim_attempts:1})
    await pay()
    assert.equal(job.status,'manual_pending')
    assert.equal(h.rows.jobs.length,1)
    assert.equal(h.rows.final_jobs.length,1)
    assert.equal(h.rows.cart_items[0].final_job_id,job.job_id)
    assert.equal(h.writes.filter(write => write.table==='jobs' && write.patch.status==='queued').length,eligible?1:0)
    assert.equal(h.writes.filter(write=>write.reservation).length,eligible && format!=='digital'?1:0)
  }
})

test('only a verified purchase-specific copy can open an independent correction, including after an interrupted copy', async () => {
  const h = makeHarness()
  const source = randomUUID()
  const order = randomUUID()
  const item = randomUUID()
  const creation = randomUUID()
  const job = randomUUID()
  const root = 'orders/' + order + '/final/books/' + source
  const pdf = root + '/pdf/' + randomUUID() + '.pdf'
  const pages = Array.from({ length: 31 }, (_, index) => {
    const path = root + '/pages/manual/page_' + String(index).padStart(2, '0') + '_' + randomUUID() + '.png'
    h.objects.set(path, Buffer.from('page ' + index))
    return { page_index: index, approved_output_path: path }
  })
  const assets = {
    schema_version: 3, asset_layout: 'single-page',
    pages: h.load('src/lib/final-page-metadata.fixture.ts').createFinalV3Metadata(n => (n + 3) % 31),
    pdf_composition: { schema_version: 3, mode: 'v3-front-cover-plus-interior-spreads',
      source_page_count: 31, expected_pdf_page_count: 16, pdf_page_count: 16 },
  }
  h.rows.final_proof_releases.push({ final_job_id: source, revision: 1, pages, output_assets: assets, pdf_path: pdf })
  h.rows.final_jobs.push({ final_job_id: source, job_id: job, order_id: order, cart_item_id: randomUUID(),
    creation_id: creation, proof_revision: 1, released_at: new Date().toISOString(), pdf_path: pdf })
  h.rows.jobs.push({ job_id: job, selected_book_type: 'Classic', customer_id: 'customer' })
  const line = { final_job_id: job, order_id: randomUUID(), creation_id: creation, cart_item_id: item,
    status: 'ordered', product_type: 'physical', package_type: 'basic', payment_id: 'paid', customer_id: 'customer',
    orders: { display_id: 'B', order_status: 'paid', payment_id: 'paid', paid_at: new Date().toISOString(), customer_id: 'customer' } }
  h.rows.cart_items.push(line)
  h.rows.book_upgrades = [{ cart_item_id: item, expired_at: null }]
  h.rows.final_print_artifacts = []
  const open = () => h.route('reopen', source, null, { revision: 1, itemId: item })
  const choices = await h.load(adminRoute + 'reopen/route.ts').GET(new Request('https://example.test/?revision=1'),
    { params: Promise.resolve({ finalJobId: source }) })
  assert.equal(choices.body.choices[0].pending, true)
  assert.equal((await open()).status, 409)
  h.rows.book_upgrades[0].created_at = new Date(Date.now() - 32 * 60000).toISOString()
  const recheck = () => h.load(adminRoute + 'reopen/route.ts').GET(new Request('https://example.test/?revision=1'),
    { params: Promise.resolve({ finalJobId: source }) })
  assert.equal((await recheck()).body.choices[0].pending, false)
  h.rows.book_upgrades[0].checkout_session_id = 'still-bound'
  assert.equal((await recheck()).body.choices[0].pending, true)
  h.rows.book_upgrades = []
  h.rows.final_print_artifacts.push({ cart_item_id: item, status: 'released' })
  assert.equal((await open()).status, 409)
  h.rows.final_print_artifacts = []
  line.orders.customer_id = 'other'
  assert.equal((await open()).status, 409)
  line.orders.customer_id = 'customer'
  const legacy = 'orders/' + order + '/final/pages/manual/page_01_' + randomUUID() + '.png'
  h.objects.set(legacy, Buffer.from('manual page'))
  pages[0].approved_output_path = legacy
  h.rows.final_job_pages.push({ final_job_id: randomUUID(), page_index: 0, approved_source: 'manual',
    manual_output_path: legacy, approved_output_path: legacy })
  assert.equal((await open()).status, 409)
  h.rows.final_job_pages.push({ final_job_id: source, page_index: 0, approved_source: 'manual',
    manual_output_path: 'other', approved_output_path: legacy })
  assert.equal((await open()).status, 409)
  h.rows.final_job_pages[1].manual_output_path = legacy
  assert.equal(h.writes.length, 0)
  let commits = 0
  h.supabaseAdmin.rpc = async (name, args) => {
    if (name === 'retire_unpublished_checkout') {
      assert.equal(args.p_item, item)
      assert.equal(args.p_source, source)
      return { error: null }
    }
    assert.equal(name, 'open_independent_proof')
    assert.equal(args.p_item, item)
    assert.equal(args.p_order, line.order_id)
    assert.equal(h.writes.length, 32)
    commits++
    line.final_job_id = randomUUID()
    h.rows.final_jobs.push({ job_id: line.final_job_id, final_job_id: args.p_destination, source_final_id: source,
      source_proof_revision: 1, cart_item_id: item })
    return { data: args.p_destination }
  }
  assert.equal((await open()).status, 503)
  assert.equal(line.final_job_id, job)
  assert.equal(h.writes.length, 31)
  h.objects.set(pdf, Buffer.from('original PDF'))
  const firstCopy = h.writes[0].copy
  const saved = h.objects.get(firstCopy)
  h.objects.set(firstCopy, Buffer.from('wrong bytes'))
  assert.equal((await open()).status, 409)
  assert.equal(commits, 0)
  h.objects.set(firstCopy, saved)
  const result = await open()
  assert.equal(result.status, 200)
  assert.equal((await open()).body.draftId, result.body.draftId)
  assert.equal(commits, 1)
  assert.equal(h.writes.length, 32)
  assert.ok(h.writes.every(write => write.copy.startsWith('orders/' + line.order_id + '/final/books/' + result.body.draftId + '/')))
  assert.equal(h.objects.get(pdf).toString(), 'original PDF')
})

test('original payment replay leaves upgraded editions alone and reconciles ordinary siblings', async () => {
  const h = makeHarness()
  Object.assign(h.rows.orders[0], { payment_id: randomUUID() })
  const pay = () => h.load('src/lib/orderFulfillment.ts').finalizeOrderPayment({
    orderId: h.orderId, customerId: 'customer', email: 'buyer@example.test', provider: 'stripe', amount: 10,
  })
  function addBook(edition) {
    const line = {
      cart_item_id: randomUUID(), order_id: h.orderId, creation_id: randomUUID(), final_job_id: null,
      status: 'ordered', product_type: 'physical', package_type: 'basic', quantity: 1, price_at_purchase: 10,
      creations: { template_id: 'story', customize_snapshot: { edition, bookType: 'basic' } },
    }
    h.rows.cart_items.push(line)
    return line
  }
  for (const edition of ['original', 'personalised']) {
    const line = addBook(edition)
    line.final_job_id = randomUUID()
    h.rows.jobs.push({ job_id: line.final_job_id, cart_item_id: line.cart_item_id, job_type: 'final', upgrade_id: randomUUID() })
    if (edition === 'original') assert.equal((await pay()).hasBookMaterials, true)
  }
  const corrected = addBook('personalised')
  corrected.final_job_id = randomUUID()
  h.rows.jobs.push({ job_id: corrected.final_job_id, cart_item_id: corrected.cart_item_id,
    job_type: 'final', input_snapshot: { correction_source: randomUUID() } })
  const protectedJobs = structuredClone(h.rows.jobs)
  const result = await pay()
  assert.equal(result.hasBookMaterials, true)
  assert.deepEqual(result.cartItemIds, h.rows.cart_items.map(line => line.cart_item_id))
  assert.deepEqual(h.rows.final_jobs, [])
  h.rows.templates = [{ template_id: 'story', default_config_path: 'synthetic' }]
  const sibling = addBook('personalised')
  await pay()
  assert.deepEqual(h.rows.jobs.slice(0, protectedJobs.length), protectedJobs)
  assert.equal(h.rows.final_jobs.length, 1)
  assert.equal(h.rows.final_jobs[0].job_id, sibling.final_job_id)
  assert.ok(sibling.final_job_id)
  const ordinaryJob = sibling.final_job_id
  sibling.final_job_id = null
  h.rows.jobs.push({ job_id: randomUUID(), cart_item_id: sibling.cart_item_id, job_type: 'final', upgrade_id: randomUUID() })
  h.rows.jobs.push({ job_id: randomUUID(), cart_item_id: sibling.cart_item_id, job_type: 'final',
    input_snapshot: { correction_source: randomUUID() } })
  await pay()
  assert.equal(sibling.final_job_id, ordinaryJob)
  assert.equal(h.rows.final_jobs.length, 1)
})

test('identical repeat artwork still requires separate publication, customer access, mail and reply clocks', async () => {
  const h = makeHarness()
  const oldOrder = h.orderId, newOrder = 'repeat-order'
  h.rows.orders.push({ ...h.rows.orders[0], order_id:newOrder, email:'repeat@example.test' })
  const png = await makePng('#be9050')
  for (const [book,order] of [['old',oldOrder],['repeat',newOrder]]) {
    h.addBook(book,'basic',png,order)
    Object.assign(h.rows.final_jobs.at(-1),{creation_id:'same-work',print_status:'locked'})
    Object.assign(h.rows.cart_items.at(-1),{creation_id:'same-work',final_job_id:book+'-execution',status:'ordered'})
  }
  const [first,next] = h.rows.final_jobs
  const publish = id => h.route('approve-all-release',id,undefined,{releaseMode:'manual'})
  const assets = () => h.load('src/lib/purchase-state.ts').loadReleasedFinalPdfAssetsByJobId([first.job_id,next.job_id])
  const { proofReplyDueAt } = h.load('src/lib/proof-review-clock.ts')
  const a = await publish('old')
  assert.equal(a.status,200,JSON.stringify(a.body))
  assert.deepEqual([...(await assets()).keys()],[first.job_id])
  assert.equal(h.mail.length,1)
  first.email_sent_at = '2026-01-01T00:00:00Z'
  const originalDeadline = proofReplyDueAt(first)
  assert.ok(originalDeadline)
  assert.equal(proofReplyDueAt(next),null)
  assert.equal(next.approved_pages??0,0)
  assert.ok(h.rows.final_job_pages.filter(page=>page.final_job_id==='repeat').every(page=>page.status==='pending_review'))
  const b = await publish('repeat')
  assert.equal(b.status,200,JSON.stringify(b.body))
  assert.equal((await h.route('release','repeat')).body.alreadyReleased,true)
  const downloads=await assets()
  assert.equal(downloads.size,2)
  assert.notEqual(a.body.pdfPath,b.body.pdfPath)
  assert.equal(downloads.get(first.job_id).pdfPath,a.body.pdfPath)
  assert.equal(downloads.get(next.job_id).pdfPath,b.body.pdfPath)
  assert.deepEqual(h.mail.map(m=>[m.orderId,m.itemId,m.to]),[
    [oldOrder,'old-line','buyer@example.test'],[newOrder,'repeat-line','repeat@example.test'],
  ])
  assert.ok(proofReplyDueAt(next)>originalDeadline)
  assert.equal(proofReplyDueAt(first),originalDeadline)
})

test('a concurrent confirmation wins one line of a multi-book purchase without dropping its sibling', async () => {
  const h = makeHarness()
  h.rows.templates = [{ template_id: 'story', default_config_path: 'synthetic' }]
  Object.assign(h.rows.orders[0], { order_status: 'paid', payment_id: randomUUID() })
  for (const quantity of [3, 1]) h.rows.cart_items.push({
    cart_item_id: randomUUID(), creation_id: randomUUID(), order_id: h.orderId, final_job_id: null,
    status: 'ordered', product_type: 'physical', package_type: 'basic', quantity, price_at_purchase: 10,
    creations: { template_id: 'story', customize_snapshot: { bookType: 'basic' } },
  })
  const from = h.supabaseAdmin.from.bind(h.supabaseAdmin)
  const winner = randomUUID()
  let conflicts = 0
  h.supabaseAdmin.from = table => {
    const query = from(table)
    if (table === 'jobs' && !conflicts) query.insert = batch => {
      assert.equal(batch.length, 2)
      h.rows.jobs.push({ ...batch[0], job_id: winner })
      conflicts++
      return { select: async () => ({ error: { code: '23505' } }) }
    }
    return query
  }
  const pay = () => h.load('src/lib/orderFulfillment.ts').finalizeOrderPayment({
    orderId:h.orderId, customerId:'customer', email:'buyer@example.test', provider:'stripe', amount:40,
  })
  await pay()
  await pay()
  assert.equal(conflicts,1)
  assert.equal(h.rows.cart_items[0].final_job_id,winner)
  assert.equal(h.rows.jobs.length,2)
  assert.equal(h.rows.final_jobs.length,2)
  for (const line of h.rows.cart_items) {
    const review = h.rows.final_jobs.find(f=>f.cart_item_id===line.cart_item_id)
    assert.equal(review.job_id,line.final_job_id)
    assert.equal(h.rows.final_job_pages.filter(p=>p.final_job_id===review.final_job_id).length,31)
  }
})

test('a physical repeat purchase uses only its own frozen production source and keeps its binding on replay', async () => {
  const h = makeHarness()
  const creationId = randomUUID()
  h.rows.templates = [{ template_id: 'story', default_config_path: 'synthetic' }]
  const original = {
    creation_id: creationId, template_id: 'story', preview_job_id: randomUUID(),
    face_source_path: 'raw-private/synthetic/portrait.png', cover_path: 'synthetic/cover.png',
  }
  function addLine(orderId, source) {
    const line = {
      cart_item_id: randomUUID(), order_id: orderId, creation_id: creationId, final_job_id: null,
      status: 'ordered', product_type: 'physical', package_type: 'basic', quantity: 1, price_at_purchase: 10,
      creations: { template_id: 'story', customize_snapshot: { bookType: 'basic', storagePath: 'later-photo.png' } },
      final_preview_purchase_sources: source,
    }
    h.rows.cart_items.push(line)
    return line
  }
  function addOrder() {
    const order = { ...h.rows.orders[0], order_id: randomUUID(), order_status: 'unpaid', payment_id: randomUUID() }
    h.rows.orders.push(order)
    return order.order_id
  }
  const pay = orderId => h.load('src/lib/orderFulfillment.ts').finalizeOrderPayment({
    orderId, customerId: 'customer', email: 'buyer@example.test', provider: 'stripe', amount: 10,
  })

  Object.assign(h.rows.orders[0], { order_status: 'unpaid', payment_id: randomUUID() })
  const first = addLine(h.orderId, original)
  await pay(h.orderId)
  const firstReview = h.rows.final_jobs[0]
  firstReview.review_status = 'released'
  const differentFace = { ...original, face_source_path: 'raw-private/synthetic/new-face.png' }
  const nextOrder = addOrder()
  const same = addLine(nextOrder, original)
  const changed = [
    addLine(nextOrder, differentFace),
    addLine(nextOrder, { ...original, cover_path: 'synthetic/new-cover.png' }),
    addLine(nextOrder, { ...original, preview_job_id: randomUUID() }),
    addLine(nextOrder, { ...original, cover_path: null }),
    addLine(nextOrder, null),
  ]
  await pay(nextOrder)
  const repeatId = same.final_job_id
  assert.ok(repeatId && repeatId !== first.final_job_id)
  const repeatReview = h.rows.final_jobs.find(review => review.job_id === repeatId)
  assert.equal(repeatReview.cart_item_id, same.cart_item_id)
  assert.equal(repeatReview.order_id, nextOrder)
  assert.equal(repeatReview.review_status, 'pending')
  assert.equal(repeatReview.released_at, null)
  assert.equal(repeatReview.approved_pages, 0)
  const changedIds = changed.map(line => line.final_job_id)
  assert.ok(changedIds.every(id => id && id !== first.final_job_id))
  assert.equal(new Set(changedIds).size, changed.length)
  assert.equal(firstReview.order_id, first.order_id)
  for (const line of [same, ...changed]) line.final_preview_purchase_sources = null
  await pay(nextOrder)
  assert.equal(same.final_job_id, repeatId)
  assert.equal(firstReview.review_status, 'released')
  assert.deepEqual(changed.map(line => line.final_job_id), changedIds)
  assert.equal(h.rows.jobs.length, 2 + changed.length)

  // Recover an interrupted first payment whose worker job exists before the review.
  const interrupted = changed[0]
  h.rows.final_jobs = h.rows.final_jobs.filter(review => review.job_id !== interrupted.final_job_id)
  const thirdOrder = addOrder()
  const third = addLine(thirdOrder, differentFace)
  await pay(thirdOrder)
  assert.notEqual(third.final_job_id, interrupted.final_job_id)
  assert.equal(h.rows.final_jobs.find(review => review.job_id === third.final_job_id).order_id, thirdOrder)
  await pay(nextOrder)
  const recovered = h.rows.final_jobs.find(review => review.job_id === interrupted.final_job_id)
  assert.equal(recovered.order_id, nextOrder)
  assert.equal(recovered.cart_item_id, interrupted.cart_item_id)

  // Identical portraits and covers across editions must never share their finished PDF.
  const newVoice = async () => {
    const id = addOrder()
    const line = addLine(id, original)
    line.package_type = 'supreme'
    await pay(id)
    return line
  }
  const voice = await newVoice()
  assert.notEqual(voice.final_job_id, first.final_job_id)
  assert.notEqual((await newVoice()).final_job_id, voice.final_job_id)
  const legacyVoice = h.rows.jobs.find(job => job.job_id === voice.final_job_id)
  delete legacyVoice.input_snapshot.interior_artwork
  await pay(voice.order_id)
  assert.equal(voice.final_job_id, legacyVoice.job_id)
  assert.notEqual((await newVoice()).final_job_id, legacyVoice.job_id)

  // A released historical job with no frozen Preview is never proof of a match.
  const oldJob = h.rows.jobs.find(job => job.job_id === first.final_job_id)
  delete oldJob.input_snapshot.purchased_preview
  const fourthOrder = addOrder()
  const fourth = addLine(fourthOrder, original)
  await pay(fourthOrder)
  assert.notEqual(fourth.final_job_id, first.final_job_id)
  assert.equal(h.rows.jobs.length, 7 + changed.length)
  assert.equal(new Set(h.rows.cart_items.map(row => row.final_job_id)).size, h.rows.cart_items.length)
  assert.equal(h.rows.final_jobs.length, h.rows.jobs.length)
})

test('delivery attaches an offer only to the new Hardcover line and sends Voice after upgrade', async t => {
  const previous = process.env.BOOK_UPGRADE_LAUNCH_AT
  t.after(() => {
    if (previous === undefined) delete process.env.BOOK_UPGRADE_LAUNCH_AT
    else process.env.BOOK_UPGRADE_LAUNCH_AT = previous
  })
  process.env.BOOK_UPGRADE_LAUNCH_AT = '2026-01-01T00:00:00Z'
  const h = makeHarness()
  h.rows.upgrade_prices = [{ source_package: 'basic', target_package: 'supreme', unit_hkd_minor: 20000 }]
  const image = await makePng('#f62626')
  for (const id of ['new', 'old', 'upgraded']) {
    h.addBook(id, 'basic', image)
    h.rows.cart_items.at(-1).quantity = 3
    if (id === 'upgraded') h.rows.final_jobs.at(-1).upgrade_id = 'settled'
    Object.assign(h.rows.orders[0], { created_at: id === 'old' ? '2025-12-01' : '2026-01-02', checkout_currency: 'HKD' })
    const result = await h.route('approve-all-release', id, undefined, { releaseMode: 'manual' })
    assert.equal(result.status, 200, JSON.stringify(result.body))
    assert.ok(result.body.emailSentAt, JSON.stringify(result.body))
    const message = h.mail.at(-1)
    assert.equal(message.itemId, id + '-line')
    assert.equal(message.bookFormat, id === 'upgraded' ? 'supreme' : 'basic')
    if (id === 'new') {
      assert.equal(message.upgradeOffer.quantity, 3)
      assert.equal(message.upgradeOffer.amount, 'HK$600')
    } else assert.ok(!message.upgradeOffer)
  }
})
