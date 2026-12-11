import test from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

test('Final Review filters native and upgraded Voice books before counting or paginating', async () => {
  const urls = []
  const client = createClient('https://local.invalid', 'fixture', {global: {
    fetch: async input => {
      urls.push(new URL(input).searchParams)
      return new Response('[]', { headers: { 'content-type': 'application/json', 'content-range': '*/0' } })
    },
  }})
  const { GET } = loadUi('app/api/admin/final-jobs/route.ts', {
    '@/lib/supabaseAdmin': {supabaseAdmin: client},
    '@/lib/adminAuth': {requireAdminCustomer: async () => ({customer_id:'test'})},
    '@/lib/http-response': {noStoreJson: body => body},
  }, { URL })
  const read = async edition => {
    const result = await GET(new Request('https://local.invalid/final-jobs?stage=print_pending&page=2&edition=' + edition))
    assert.equal(result.total, 0)
    const params = urls.pop()
    assert.equal(params.get('edition_line.package_type'), 'eq.' + edition)
    assert.equal(params.get('offset'), '40')
    assert.ok(params.getAll('or').some(or => or.includes('print_status')))
    return params
  }
  const voice = await read('supreme')
  assert.match(voice.get('select'), /edition_line:cart_items!final_jobs_cart_item_id_fkey\(\)/)
  assert.ok(voice.getAll('or').includes('(upgrade_id.not.is.null,edition_line.not.is.null)'))
  const basic = await read('basic')
  assert.equal(basic.get('upgrade_id'), 'is.null')
  assert.match(basic.get('select'), /edition_line:cart_items!final_jobs_cart_item_id_fkey!inner/)
})
