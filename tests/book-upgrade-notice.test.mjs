import assert from 'node:assert/strict'
import test from 'node:test'
import { loadUi } from './helpers/preview-uiux-harness.mjs'

class EmailNotAcceptedError extends Error {}

function fixture() {
  const event = {
    email_event_id: 'event', email_key: 'book_upgrade_confirmed', idempotency_key: 'book_upgrade_confirmed:u',
    order_id: 'order', customer_id: 'owner', to_email: 'buyer@example.invalid', final_job_id: 'final',
    status: 'pending', updated_at: 'initial', context: { cartItemId: 'book', upgradeId: 'u', dispatch: 'queued' },
  }
  const receipt = { upgrade_id: 'u', cart_item_id: 'book', target_package: 'supreme', paid_at: 'paid', currency: 'HKD', amount_minor: 40000 }
  const order = { order_id: 'order', customer_id: 'owner', email: event.to_email }
  const book = { cart_item_id: 'book', creation_id: 'story', edition: 'personalised', package_type: 'supreme', can_submit_voice: true }
  const final = {
    upgrade_id: 'u', final_job_id: 'final', order_id: 'order', cart_item_id: 'book', creation_id: 'story',
    creations: { customize_snapshot: { childName: 'Alex' }, templates: { name: 'Moon Valley' } },
  }
  const tables = { email_events: event, book_upgrades: receipt, orders: order, final_jobs: final }
  const supabaseAdmin = {
    from(table) {
      const row = tables[table]
      const filters = []
      let patch
      return {
        select() { return this },
        eq(key, value) { filters.push([key,value]); return this },
        update(value) { patch = value; return this },
        async maybeSingle() {
          for (const [key,value] of filters) {
            const current = key === 'context->>dispatch' ? row.context.dispatch : row[key]
            if (current !== value) return { data: null }
          }
          if (patch) Object.assign(row, patch)
          return { data: structuredClone(row) }
        },
      }
    },
  }
  const sent = []
  const mail = {
    EmailNotAcceptedError,
    async sendClaimedUpgradeNotice(message) { sent.push(message); return 'receipt' },
  }
  const api = loadUi('src/lib/book-upgrade-notice.ts', {
    'server-only': {}, '@/lib/supabaseAdmin': { supabaseAdmin }, '@/lib/email': mail,
    '@/components/emails/BookUpgradeEmail': { BOOK_UPGRADE_SUBJECT: 'Confirmed' },
    '@/lib/i18n-config': {},
    '@/lib/order-materials-server': { loadOrderMaterials: async () => ({ items: [book] }) },
    '@/lib/emailEvents': {
      markEmailEventSent: async () => { event.status = 'sent' },
      markEmailEventFailed: async () => { event.status = 'failed' },
    },
  })
  return { dispatch: () => api.dispatchUpgradeNotice('u'), sent, event, receipt, order, book, final, mail }
}

test('concurrent settlement callbacks send one confirmation with the full paid amount', async () => {
  const h = fixture()
  await Promise.all([h.dispatch(), h.dispatch()])
  assert.equal(await h.dispatch(), 'sent')
  assert.equal(h.sent.length, 1)
  assert.equal(h.sent[0].bookTitle, "Alex's Moon Valley")
  assert.match(h.sent[0].amount, /^HKD\s400\.00$/)
  assert.equal(h.sent[0].itemId, 'book')
  assert.equal(h.sent[0].to, h.order.email)
})

test('Original uses the story title and respects zero-decimal currencies', async () => {
  const h = fixture()
  h.book.edition = 'original'
  h.receipt.currency = 'JPY'
  await h.dispatch()
  assert.equal(h.sent[0].bookTitle, 'Moon Valley')
  assert.match(h.sent[0].amount, /^JPY\s40,000$/)
})

test('unverified recipients, books and payments cannot trigger delivery', async () => {
  for (const change of [
    h => { h.order.email = 'other@example.invalid' },
    h => { h.final.cart_item_id = 'sibling' },
    h => { h.receipt.paid_at = null },
    h => { h.receipt.currency = 'XXX' },
    h => { h.book.can_submit_voice = false },
  ]) {
    const h = fixture()
    change(h)
    await assert.rejects(h.dispatch())
    assert.equal(h.sent.length, 0)
    assert.equal(h.event.context.dispatch, 'queued')
  }
})

test('only confirmed rejection permits retry, unknown acceptance remains pending', async () => {
  const h = fixture()
  h.mail.sendClaimedUpgradeNotice = async () => { throw new EmailNotAcceptedError('rejected') }
  assert.equal(await h.dispatch(), 'failed')
  h.mail.sendClaimedUpgradeNotice = async () => { throw new Error('unknown') }
  assert.equal(await h.dispatch(), 'awaiting_confirmation')
  h.mail.sendClaimedUpgradeNotice = () => assert.fail('duplicate attempt')
  assert.equal(await h.dispatch(), 'awaiting_confirmation')
})
