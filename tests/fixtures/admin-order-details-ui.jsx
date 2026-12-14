import { act, useState } from 'react'
import { OrderManagementCard } from '../../components/admin/sections/orders/OrderManagementCard'

const books = [
  { itemId: 'line-0', personalisation: 'Personalise', edition: 'basic', finalJobId: 'final-0', title: 'Mira Adventure', quantity: 2 },
  { itemId: 'line-1', personalisation: 'Original', edition: 'supreme', finalJobId: 'final-1', title: 'Alex Adventure', quantity: 1 },
].map(book => ({ ...book, cover: null, physical: true }))
const order = {
  order_id: 'order-1', display_id: 'DEMO-1042', order_status: 'production', book_progress_manual: true, books,
  email: 'sample@example.test', created_at: '2026-11-20T06:35:00Z', logistics_updated_at: null,
  shipping_address: { firstName: 'Alex', lastName: 'Morgan', phone: '12345678', addressLine1: 'Example Lane', city: 'Hong Kong' },
  production_progress: { itemCount: 3, printReleasedCount: 0, printTotalCount: 2, pdfReleasedCount: 2, pdfTotalCount: 2, missingJobCount: 0 },
}
function Demo() {
  const [expanded, setExpanded] = useState(false)
  const [saved, setSaved] = useState(order)
  return <OrderManagementCard order={saved} orderGroup="active" expanded={expanded} onToggle={() => setExpanded(!expanded)} onCommitted={setSaved} />
}

export async function verifyOrderDetails(root, check, click, waitFor) {
  let conflictPatch
  let saves = 0
  let resumes = 0
  const requests = []
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin)
    requests.push(url.pathname)
    if (url.pathname.endsWith('/production')) return Response.json({ order: { displayId: order.display_id }, jobs: books.map(b => ({ key: b.itemId, displayTitle: b.title, requiresPrint: b.physical, finalJobId: b.finalJobId, cartItemId: b.itemId, thumbnailUrl: '/cover-' + b.itemId })) })
    if (url.pathname.endsWith('/email-activity')) return Response.json({ total: 2, events: [
      { email_event_id: 'e1', email_key: 'final_delivery', final_job_id: 'final-1', status: 'sent', created_at: order.created_at },
      { email_event_id: 'e2', email_key: 'order_confirmation', provider_delivery_status: 'delivered', status: 'sent', created_at: order.created_at },
    ] })
    if (url.pathname.endsWith('/shipping')) return Response.json({ shipping: { provider: null, autoDelivery: false, events: [] } })
    if (url.pathname.endsWith('/progress') && options.method === 'PATCH') {
      const body = JSON.parse(options.body)
      check(body.action === 'resume' && body.expectedUpdatedAt === null, 'Resume lost its version or sent the wrong action')
      resumes++
      return Response.json({ order: { ...order, order_status: 'paid', book_progress_manual: false } })
    }
    if (url.pathname.endsWith('/logistics') && options.method === 'PATCH') {
      const patch = JSON.parse(options.body)
      if (url.pathname.includes('/concurrent/')) {
        conflictPatch = patch
        return Response.json({ error: 'Order changed' }, { status: 409 })
      }
      check(patch.expectedStatus === (saves ? 'shipped' : 'paid') && patch.orderStatus === (saves ? 'delivered' : 'shipped'), 'Incorrect persisted state or target')
      saves++
      return Response.json({ order: { ...order, order_status: patch.orderStatus, book_progress_manual: false }, emailStatus: 'failed', emailError: 'fixture' })
    }
    throw Error('Unexpected Order request ' + url.pathname)
  }
  await act(async () => root.render(<Demo />))
  const article = document.querySelector('article')
  const chip = [...article.querySelectorAll('button')].find(b => b.textContent.includes('Hardcover × 2'))
  await click(chip)
  const popover = document.querySelector('[role=region][aria-label=Hardcover]')
  check(popover?.textContent.includes('Mira Adventure') && !popover.textContent.includes('Alex Adventure'), 'Wrong edition popover')
  await waitFor(() => popover.querySelector('img')?.src.endsWith('cover-line-0'))
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
  await click(article.querySelector('button[aria-expanded=false]'))
  const dialog = document.querySelector('[role=dialog]')
  for (const book of books) {
    const item = [...dialog.querySelectorAll('li')].find(row => row.textContent.includes(book.title))
    check(item?.textContent.includes(book.personalisation), 'Order item is missing its book category')
  }
  check(dialog?.textContent.includes('Example Lane') && dialog.textContent.includes('12345678'), 'Shipping info missing')
  await click([...dialog.querySelectorAll('button')].find(b => b.textContent.includes('Hardcover × 2')))
  const inlineList = dialog.querySelector('[role=region][aria-label=Hardcover]')
  check(inlineList?.textContent.includes('Mira Adventure'), 'Expanded edition list escaped the order dialog')
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})))
  check(dialog.isConnected && !inlineList.isConnected, 'Escape should close the edition list first')
  let clipboard = ''
  const writeText = navigator.clipboard.writeText
  navigator.clipboard.writeText = async value => { clipboard = value }
  await click(dialog.querySelector('[aria-label="Copy order number"]'))
  navigator.clipboard.writeText = writeText
  check(clipboard === order.display_id, 'Copy must use the displayed order number')
  const shipping = [...dialog.querySelectorAll('details')].find(d => d.querySelector('summary')?.textContent.includes('Shipping operations'))
  await click(shipping.querySelector('summary'))
  await waitFor(() => shipping.querySelector('input[type=checkbox]'))
  await click(shipping.querySelector('input[type=checkbox]'))
  check(dialog.querySelector('select').matches(':disabled'), 'A provider draft must be protected from a status update')
  await click(shipping.querySelector('summary'))
  await click(shipping.querySelector('summary'))
  check(shipping.querySelector('input[type=checkbox]').checked, 'Collapsing shipping lost provider edits')
  for (const book of books) for (const version of ['pdf','print']) {
    const link = dialog.querySelector(`a[aria-label="Open ${version === 'pdf' ? 'PDF' : 'Print'} for ${book.title}"]`)
    const params = new URL(link.href).searchParams
    check(params.get('order') === order.order_id && params.get('job') === book.finalJobId && params.get('item') === book.itemId && params.get('version') === version, 'Incorrect book link')
  }
  for (const mode of ['pdf','print']) {
    const label = mode === 'pdf' ? 'PDF' : 'Print'
    await click(dialog.querySelector(`[aria-label="Open ${label} production snapshot"]`))
    await waitFor(() => dialog.querySelectorAll('article a').length === books.length)
    const links = [...dialog.querySelectorAll('article a')]
    for (const [i,link] of links.entries()) {
      const url = new URL(link.href)
      check(url.pathname === '/admin/finals' && url.searchParams.get('job') === books[i].finalJobId && url.searchParams.get('item') === books[i].itemId && url.searchParams.get('order') === order.order_id && url.searchParams.get('version') === mode, 'Snapshot opened another order line or review tab')
    }
    await click([...dialog.querySelectorAll('button')].find(b => b.textContent.trim() === 'Back to order'))
    check(!dialog.querySelector('article a'), 'Snapshot did not close')
  }
  check(shipping.querySelector('input[type=checkbox]').checked, 'Inspecting production discarded shipping edits')
  await click([...shipping.querySelectorAll('button')].find(b => b.textContent.trim() === 'Discard'))
  check(!dialog.querySelector('select').matches(':disabled'), 'Discarding provider edits should unlock status')
  await click(shipping.querySelector('summary'))
  const history = [...dialog.querySelectorAll('details')].find(d => d.textContent.includes('Email activity'))
  check(history.open, 'Email history should be visible in order details')
  await click(history.querySelector('summary'))
  check(!history.open, 'Email history should collapse')
  await click(history.querySelector('summary'))
  await waitFor(() => history.textContent.includes('Entire order'))
  check(history.textContent.includes('Alex Adventure') && history.textContent.includes('Sent · delivery unconfirmed') && history.textContent.includes('delivered'), 'Incorrect mail scope/evidence')
  const status = dialog.querySelector('select')
  const resumeButton = [...dialog.querySelectorAll('button')].find(b => b.textContent.trim() === 'Resume automatic progress')
  check(resumeButton && !resumeButton.disabled, 'Manual Printing must offer a visible resume action')
  await act(async () => { status.value = 'preview_ready'; status.dispatchEvent(new Event('change',{bubbles:true})) })
  check(resumeButton.disabled, 'Resuming must protect the unsaved correction')
  await click([...dialog.querySelectorAll('button')].find(b => b.textContent.trim() === 'Discard'))
  await click(resumeButton)
  await waitFor(() => status.value === 'paid' && resumeButton.disabled)
  check(resumes === 1 && !saves, 'Resume must use only the progress endpoint')
  check([...status.options].map(o=>o.text).join('|') === 'Order Confirmed|Preview Ready|Printing|Shipped|Delivered', 'Physical order status options are out of sequence')
  await act(async () => { status.value = 'shipped'; status.dispatchEvent(new Event('change',{bubbles:true})) })
  check(!saves, 'Changing selection saved prematurely')
  await click([...dialog.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save changes'))
  await waitFor(() => dialog.textContent.includes('email failed'))
  check(saves === 1 && article.textContent.includes('Shipped'), 'Persisted status missing after email failure')
  check(resumeButton.disabled && dialog.textContent.includes('Production tracking ends at shipment.'), 'Shipped offered production resume')
  await act(async () => { status.value = 'delivered'; status.dispatchEvent(new Event('change',{bubbles:true})) })
  await click([...dialog.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save changes'))
  await waitFor(() => article.textContent.includes('Delivered'))
  check(resumeButton.disabled && resumes === 1 && saves === 2, 'Delivered resumed production')
  const digital = {
    ...order, order_id: 'order-digital', order_status: 'paid', book_progress: 'pdf_ready', book_progress_manual: false,
    books: [{...books[0], physical:false, edition:'digital'}],
    production_progress:{...order.production_progress, printTotalCount:0, itemCount:1},
  }
  await act(async () => root.render(<OrderManagementCard key="pdf" order={digital} orderGroup="pdf_ready" expanded onToggle={()=>{}} onCommitted={()=>{}}/>))
  const digitalDialog = document.querySelector('[role=dialog]')
  check(!digitalDialog.querySelector('[aria-label="Open Print production snapshot"],a[aria-label^="Open Print"],select'), 'Digital order offered physical or manual stages')
  check(digitalDialog.querySelector('[aria-current=step]').textContent === 'PDF Ready', 'Digital release stage lost')
  check(!digitalDialog.textContent.includes('Shipping operations') && !digitalDialog.textContent.includes('Shipping details'), 'Digital order offered logistics')
  const pending = {...digital, book_progress:null, production_progress:{...digital.production_progress, pdfReleasedCount:0, pdfTotalCount:1}}
  await act(async () => root.render(<OrderManagementCard key="pending" order={pending} orderGroup="active" expanded onToggle={()=>{}} onCommitted={()=>{}}/>))
  const pendingDialog = document.querySelector('[role=dialog]')
  check(pendingDialog.querySelector('[aria-current=step]').textContent === 'Order Confirmed' && pendingDialog.textContent.includes('PDF Ready'), 'Pending digital order hid its future stage')
  check(pendingDialog.querySelector('a[aria-label^="Open PDF"]').href.includes('item=line-0'), 'Lost per-book release entry')
  for (const [count,stage] of [[0,'Order Confirmed'],[1,'PDF Ready']]) {
    const legacy = {...pending, order_status:'production', production_progress:{...pending.production_progress,pdfReleasedCount:count}}
    await act(async () => root.render(<OrderManagementCard key={'legacy'+count} order={legacy} orderGroup="active" expanded onToggle={()=>{}} onCommitted={()=>{}}/>))
    check(document.querySelector('[role=dialog] [aria-current=step]').textContent === stage, 'Legacy digital row showed physical production')
  }
  const mixed = {...order, order_status:'paid', book_progress_manual:false, books:[digital.books[0], books[1]]}
  await act(async () => root.render(<OrderManagementCard key="mixed" order={mixed} orderGroup="active" expanded onToggle={()=>{}} onCommitted={()=>{}}/>))
  const mixedDialog = document.querySelector('[role=dialog]')
  check(mixedDialog.textContent.includes('apply to physical books only') && [...mixedDialog.querySelector('select').options].some(o => o.value === 'shipped'), 'Mixed order lost shipment context')
  check(mixedDialog.querySelectorAll('a[aria-label^="Open Print"]').length === 1 && mixedDialog.querySelectorAll('a[aria-label^="Open PDF"]').length === 2, 'Mixed order linked to the wrong book stages')
  await act(async () => root.render(<OrderManagementCard key="refunded" order={{...digital,order_status:'refunded'}} orderGroup="refunded" expanded onToggle={()=>{}} onCommitted={()=>{}}/>))
  const readonly = document.querySelector('[role=dialog]')
  check(!readonly.querySelector('select') && !readonly.textContent.includes('Shipping operations'), 'Read-only order exposed editing controls')
  // A refresh while a draft is closed must not give stale edits a newer write token.
  const original = { ...order, order_id: 'concurrent', order_status: 'shipped', tracking_number: 'FIRST', logistics_updated_at: '2026-11-20T08:00:00Z' }
  const refreshed = { ...original, tracking_number: 'OTHER', logistics_updated_at: '2026-11-20T09:00:00Z' }
  const show = (row, expanded) => act(async () => root.render(
    <OrderManagementCard key="concurrent" now={Date.now()} order={row} orderGroup="active"
      expanded={expanded} onToggle={() => {}} onCommitted={() => {}} />
  ))
  await show(original, true)
  const tracking = () => document.querySelector('input[placeholder="Tracking number"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(tracking(), 'MY-DRAFT')
    tracking().dispatchEvent(new Event('input', { bubbles: true }))
  })
  await show(original, false)
  await show(refreshed, false)
  await show(refreshed, true)
  const action = label => [...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === label)
  check(tracking().value === 'MY-DRAFT', 'Refresh lost unsaved edits')
  await click(action('Save changes'))
  await waitFor(() => conflictPatch)
  check(conflictPatch.expectedUpdatedAt === original.logistics_updated_at && conflictPatch.trackingNumber === 'MY-DRAFT',
    'Refresh paired a dirty draft with another operator’s version')
  await click(action('Discard'))
  await waitFor(() => tracking().value === 'OTHER')
  check(!requests.some(p => p.includes('/signature-voice')), 'Orders accessed recordings')
}
