import test from 'node:test'
import assert from 'node:assert/strict'
import { prepareArtworkPages } from '../src/lib/final-artwork-admin.ts'

const rows = Array.from({length:31}, (_,i) => ({page_index: i+11, output_order:i, source:i?'face':'cover', state:'ready', object_path:'image-'+i}))
test('only sign completed objects and keep missing or rejected pages visible', async () => {
  const mixed = rows.map(p => p.output_order === 4 ? {...p,state:'rejected'} : p)
  const pages = await prepareArtworkPages(mixed.reverse(), async keys => {
    assert.equal(keys.includes('image-4'),false)
    return new Map(keys.filter(k => k !== 'image-1').map(k => [k,'signed/'+k]))
  })
  assert.equal(pages[1].state,'unavailable')
  assert.equal(pages[4].url,null)
  assert.equal(pages[0].url,'signed/image-0')
  assert.ok(pages.every(p => !('object_path' in p)))
  for (const bad of [rows.slice(1),rows.map((p,i) => i===10? rows[1]:p)]) {
    await assert.rejects(prepareArtworkPages(bad, () => assert.fail('signed invalid layout')), /Incomplete/)
  }
})
