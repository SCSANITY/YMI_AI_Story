import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

function harness({ rows, jobs, fail = false, pages = [{ page_index: 0, storage_path: 'synthetic/cover.webp' }], signedUrl = 'https://example.test/cover.webp' }) {
  const calls = []
  const supabaseAdmin = {
    from(table) {
      const query = { then(resolve, reject) {
        if (fail && table === 'jobs') return Promise.reject(new Error('synthetic outage')).then(resolve, reject)
        const data = table === 'cart_items' ? rows : jobs ?? rows.map(row => ({
          job_id: row.creations.preview_job_id, output_assets: { bucket: 'raw-private', pages },
        })).filter(job => job.job_id)
        return Promise.resolve({ data, error: null }).then(resolve, reject)
      } }
      for (const method of ['select', 'eq', 'in']) {
        query[method] = (...args) => { calls.push([table, method, ...args]); return query }
      }
      return query
    },
    storage: { from(bucket) { return { createSignedUrl: async (path, ttl) => {
      calls.push(['sign', bucket, path, ttl])
      if (path === 'broken') throw Error('synthetic failure')
      if (path.startsWith('ok-')) return { data: { signedUrl: 'https://example.test/' + path } }
      return { data: signedUrl ? { signedUrl } : null }
    } } } },
  }
  const cache = new Map()
  function load(file) {
    if (cache.has(file)) return cache.get(file)
    const fixtureModule = { exports: {} }
    cache.set(file, fixtureModule.exports)
    vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/' + file + '.ts', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, { module: fixtureModule, exports: fixtureModule.exports, require(name) {
      if (name === '@/lib/locale-pricing') return { convertUsdToCurrency: value => value }
      if (name === '@/lib/christmas-gift-pricing') return { readGiftOrderAmounts: () => null }
      if (name === '@/lib/supabaseAdmin') return { supabaseAdmin }
      if (name === '@/lib/personalized-book-title') return load('personalized-book-title')
      if (name === '@/lib/storage-signing-policy') return { assertSignableStorageBucket: bucket => bucket }
      if (name.startsWith('@/lib/')) return {} // Other fulfillment paths are not executed.
      throw new Error('Unexpected dependency: ' + name)
    } })
    return fixtureModule.exports
  }
  return { api: load('orderFulfillment'), calls }
}

const creation = (name, job) => ({ product_type: 'physical', package_type: 'basic', quantity: 1, creations: {
  template_id: 'Adventure_story', templates: { name: 'Forest Adventure' },
  customize_snapshot: { childName: name }, preview_job_id: job,
} })

test('confirmation cover title belongs to the displayed Creation even when receipt order differs', async () => {
  const h = harness({ rows: [creation('Alston', null), creation('Sonia', 'sonia-preview')] })
  const books = await h.api.loadOrderItemsWithCovers('synthetic-order')
  assert.equal(books[0].coverImageUrl, undefined)
  assert.equal(books[1].name, "Sonia's Forest Adventure")
  assert.equal(books[1].coverImageUrl, 'https://example.test/cover.webp')
  assert.ok(h.calls.some(call => call[0] === 'jobs' && call[1] === 'in' && call[2] === 'job_id' && call[3][0] === 'sonia-preview'))
  assert.deepEqual(h.calls.find(call => call[0] === 'sign'), ['sign', 'raw-private', 'synthetic/cover.webp', 31536000])
})

test('reminder edition follows each creation, independent of signing, quantity and selected package', async () => {
  const line = (snapshot, job, type, quantity = 1) => ({
    ...creation('Demo', job), quantity, package_type: type, product_type: type === 'digital' ? 'ebook' : 'physical',
    creations: { ...creation('Demo', job).creations, customize_snapshot: snapshot },
  })
  const h = harness({ fail: true, rows: [
    line({ textOverrides: { child_name: 'Mia' } }, 'p1', 'digital'),
    line({ edition: 'original' }, 'p2', 'supreme', 2),
    line({ edition: 'personalised' }, null, 'basic'),
    line({}, null, 'digital'),
    line({ source: 'christmas-gift' }, 'p3', 'softcover'),
    line({ edition: 'unknown' }, 'p4', 'basic'),
    line(null, null, null),
  ] })
  const books = await h.api.loadOrderItemsWithCovers('order')
  assert.deepEqual(Array.from(books, b => b.edition), ['personalised', 'original', 'personalised', undefined, undefined, undefined, undefined])
  assert.deepEqual(Array.from(books, b => b.packageType), ['digital', 'supreme', 'basic', 'digital', 'softcover', 'basic', null])
  assert.equal(books[1].quantity, 2)
  assert.ok(books.every(b => !b.coverImageUrl))
  const shipment = await h.api.loadOrderItemsWithCovers('order', 'shipment')
  assert.ok(shipment.every(b => !('edition' in b)))
})

test('one physical line keeps its title and image in reminder and shipment', async () => {
  const h = harness({ rows: [creation('Alston', 'alston-preview')] })
  for (const scope of ['reminder', 'shipment']) {
    const [book] = await h.api.loadOrderItemsWithCovers('synthetic-order', scope)
    assert.equal(book.name, "Alston's Forest Adventure")
    assert.equal(book.coverImageUrl, 'https://example.test/cover.webp')
  }
})

test('missing preview, output, failed job lookup or signature retains placeholder and quantity', async () => {
  for (const fixture of [
    { rows: [creation('Alston', null)] },
    { rows: [creation('Alston', 'preview')], pages: [] },
    { rows: [creation('Alston', 'preview')], signedUrl: null },
    { rows: [creation('Alston', 'preview')], fail: true },
  ]) {
    const [book] = await harness(fixture).api.loadOrderItemsWithCovers('synthetic-order')
    assert.equal(book.coverImageUrl, undefined)
    assert.equal(book.quantity, 1)
  }
})

const job = (job_id, storage_path) => ({
  job_id, output_assets: { pages: [{page_index: 1, storage_path:'not-the-cover'}, {page_index: 0, storage_path}] },
})

test('shipment filters digital before signing, uses paid preview and current upgrade, keeps paired covers in one batch', async () => {
  const rows = [
    { ...creation('Jo', 'pdf'), product_type: 'ebook', package_type: 'digital' },
    { ...creation('Kai', 'changed'), final_preview_purchase_sources: {preview_job_id:'kai'}, quantity:2 },
    { ...creation('Eva', 'eve'), current_final:{upgrade_id:'upgrade'} },
    { ...creation('Kai', 'kai'), package_type: 'softcover' },
  ]
  const h = harness({ rows, jobs:[job('eve','ok-eve'), job('kai','ok-kai')] })
  const books = await h.api.loadOrderItemsWithCovers('synthetic-order','shipment')
  assert.equal(books.length,3)
  assert.deepEqual(h.calls.filter(c=>c[1]==='in').map(c=>Array.from(c[3])),[['kai','eve']])
  assert.equal(h.calls.filter(c=>c[0]==='sign').length,2)
  assert.equal(books[0].quantity,2)
  assert.equal(books[0].coverImageUrl,'https://example.test/ok-kai')
  assert.equal(books[1].name,"Eva's Forest Adventure")
  assert.equal(books[1].packageType,'supreme')
  assert.equal(books[1].coverImageUrl,'https://example.test/ok-eve')
  assert.equal(books[2].packageType,'softcover')
  assert.equal(books[2].coverImageUrl,books[0].coverImageUrl)
})

test('signing failure does not suppress the next book', async () => {
  const h = harness({rows:[creation('A','a'),creation('B','b')],jobs:[job('a','broken'),job('b','ok-b')]})
  const books=await h.api.loadOrderItemsWithCovers('order','shipment')
  assert.equal(books[0].coverImageUrl,undefined)
  assert.equal(books[1].coverImageUrl,'https://example.test/ok-b')
})

test('real paid receipt builder pairs by purchase ID with reversed rows, duplicate titles and missing IDs', async () => {
  const rows = [
    { ...creation('Mia', 'a'), cart_item_id: 'a', price_at_purchase: 36 },
    { ...creation('Mia', 'b'), cart_item_id: 'b', package_type: 'digital', product_type: 'ebook', price_at_purchase: 10 },
  ]
  const h = harness({rows, jobs:[job('a','ok-a'), job('b','ok-b')]})
  const books = await h.api.buildReceiptItems(rows, [
    {id:'b',quantity:2,priceAtPurchase:10}, {id:'unknown'}, {id:'a',quantity:1,priceAtPurchase:36},
  ], 'USD')
  assert.equal(books[0].name,books[2].name)
  assert.equal(books[0].coverImageUrl,'https://example.test/ok-b')
  assert.equal(books[0].quantity,2)
  assert.equal(books[0].unitPrice,10)
  assert.equal(books[1].coverImageUrl,undefined)
  assert.equal(books[2].coverImageUrl,'https://example.test/ok-a')
  const fallback = await h.api.buildReceiptItems(rows, [], 'USD')
  assert.equal(fallback[0].unitPrice,36)
  assert.equal(fallback[1].coverImageUrl,'https://example.test/ok-b')
  assert.equal(fallback[1].packageType,'digital')
})
