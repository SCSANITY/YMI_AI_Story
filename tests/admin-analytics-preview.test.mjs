import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import vm from 'node:vm'

const { outputFiles } = await build({
  entryPoints: ['src/lib/admin-operational-analytics-server.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  external: ['server-only', '@/lib/supabaseAdmin'],
})

function fixture(owner = 'anon') {
  const photo = 'user-assets/anon/guest/face_image/original.jpg'
  const job = {
    job_id: 'preview-a',
    created_at: '2026-12-08T14:00:00Z',
    status: 'done',
    owner_type: owner,
    customer_id: owner === 'customer' ? 'member' : null,
    anon_session_id: 'guest',
    face_source_path: 'raw-private/' + photo,
    child_name: '  Alex ',
    child_age: '7',
    story_language: 'Traditional Chinese',
    template_id: 'lantern',
    output_assets: {
      bucket: 'raw-private',
      schema_version: 3,
      asset_layout: 'single-page',
      pages: [2, 0, 1].map((i) => ({
        page_index: i,
        preview_order: i,
        output_order: i,
        page_number: i || null,
        spread_index: i ? 1 : 0,
        side: [null, 'left', 'right'][i],
        role: i ? 'preview_interior' : 'preview_cover',
        storage_path:
          'jobs/2026/12/08/preview-a/attempt_001/output/page_0' + i + '.webp',
      })),
    },
  }
  const signed = []
  function sign(path) {
    signed.push(path)
    return { path, signedUrl: 'signed-' + signed.length }
  }
  const db = {
    storage: {
      from(bucket) {
        assert.equal(bucket, 'raw-private')
        return {
          createSignedUrl: async (path) => ({ data: sign(path) }),
          createSignedUrls: async (paths) => ({ data: paths.map(sign) }),
        }
      },
    },
    from(table) {
      const filters = {}
      return {
        select() {
          return this
        },
        eq(k, v) {
          filters[k] = v
          return this
        },
        order() {
          return this
        },
        gte() {
          return this
        },
        lte() {
          return this
        },
        range() {
          return { data: [job] }
        },
        single() {
          return { data: job }
        },
        in() {
          return { data: [] }
        },
        then(resolve) {
          resolve({ data: [] })
        },
        maybeSingle() {
          assert.equal(table, 'user_assets')
          const matches =
            filters.asset_type === 'face_image' &&
            filters.owner_type === owner &&
            filters.storage_path === photo &&
            (owner === 'anon'
              ? filters.anon_session_id === 'guest'
              : filters.customer_id === 'member')
          return { data: matches ? { asset_id: 'original' } : null }
        },
      }
    },
  }
  const service = { exports: {} }
  vm.runInNewContext(outputFiles[0].text, {
    module: service,
    require(name) {
      if (name === '@/lib/supabaseAdmin') return { supabaseAdmin: db }
      if (name === 'server-only') return {}
      if (name === 'node:crypto') return cryptoModule
      throw new Error(name)
    },
  })
  return {
    job,
    signed,
    photo,
    detail: () => service.exports.activityDetail('preview', job.job_id),
    list: () =>
      service.exports.listActivity(
        'preview',
        job.created_at,
        job.created_at,
        0,
        5,
      ),
  }
}
import * as cryptoModule from 'node:crypto'

test('list signs just the generated cover, detail keeps original input and orders the spread', async () => {
  for (const owner of ['anon', 'customer']) {
    const { job, signed, photo, detail, list } = fixture(owner)
    const [right, cover, left] = job.output_assets.pages
    assert.equal((await list()).rows[0].image, 'signed-1')
    assert.deepEqual(signed, [cover.storage_path])
    const result = await detail()
    assert.deepEqual(signed, [
      cover.storage_path,
      photo,
      cover.storage_path,
      left.storage_path,
      right.storage_path,
    ])
    assert.equal(result.personalisation.child, 'Alex')
    assert.equal(result.personalisation.age, '7')
    assert.equal(result.personalisation.language, 'Traditional Chinese')
    assert.equal(result.media.photo, 'signed-2')
    assert.equal(result.media.spreads[0].left, 'signed-4')
    assert.equal(result.media.spreads[0].right, 'signed-5')
    assert.equal(result.row.status, 'Ready')
    assert.doesNotMatch(JSON.stringify(result), /user-assets|attempt_001/)
  }
})

test('wrong owner, foreign output or missing page cannot substitute another image', async () => {
  const { job, signed, detail } = fixture()
  job.face_source_path = 'raw-private/user-assets/anon/other/face_image/new.jpg'
  job.output_assets.pages[1].storage_path =
    job.output_assets.pages[1].storage_path.replace('preview-a', 'preview-b')
  job.output_assets.pages.pop()
  const result = await detail()
  assert.equal(result.media.photo, undefined)
  assert.equal(result.row.image, undefined)
  assert.equal(result.row.status, 'Incomplete')
  assert.equal(result.media.spreads[0].left, undefined)
  assert.deepEqual(signed, [job.output_assets.pages[0].storage_path])
})
test('failed job retains identity when storage is unavailable', async () => {
  const { job, detail, signed } = fixture()
  job.status = 'failed'
  job.output_assets = null
  job.face_source_path = null
  const result = await detail()
  assert.equal(result.row.status, 'Failed')
  assert.match(result.row.identity, /Guest/)
  assert.deepEqual(signed, [])
})

test('old jobs without saved personalisation leave all three details unknown', async () => {
  const { job, detail } = fixture()
  delete job.child_name
  delete job.child_age
  delete job.story_language
  assert.deepEqual({ ...(await detail()).personalisation }, { child: null, age: null, language: null })
})
