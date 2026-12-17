import assert from 'node:assert/strict'
import test from 'node:test'
import { customerRuntime, deferred } from './helpers/customer-event-harness.mjs'
import { loadUi, uiNodes, uiText } from './helpers/preview-uiux-harness.mjs'

const fields = ['firstName','lastName','email','country','shippingRegionKey','shippingDestinationLabel','region','city','addressLine1','addressLine2','addressLine3','zip','phone','company','recipientEmail','vatNumber','eoriNumber','iossNumber']
const empty = Object.fromEntries(fields.map(key => [key, '']))
const address = { ...empty, firstName: 'Test', lastName: 'Reader', email: 'reader@example.test', country: 'HK', region: 'Hong Kong', city: 'Hong Kong', addressLine1: '1 Example Street', zip: '000000', phone: '+85212345678' }
const snapshot = { zoneCode: 'HK', methodCode: 'speedy', methodName: 'Speedy', originalShippingAmountUsd: 20, shippingDiscountPercent: 60 }
const summary = {
  productDiscountInstrumentId: 'product', shippingDiscountInstrumentId: 'shipping',
  productDiscountAmountUsd: 5, shippingDiscountAmountUsd: 3,
  productDiscount: { instrumentId: 'product', instrumentType: 'promo_code', code: 'BOOK5', label: 'BOOK5' },
  shippingDiscount: { instrumentId: 'shipping', instrumentType: 'promo_code', code: 'SHIP3', label: 'SHIP3' },
}
const order = () => ({ order_id: 'order-1', order_status: 'unpaid', shipping_address: address, email: address.email,
  shipping_amount_usd: 8, shipping_method: 'speedy', shipping_rate_snapshot: snapshot,
  applied_product_discount_instrument_id: 'product', applied_shipping_discount_instrument_id: 'shipping', checkout_discounts: summary })
const item = { id: 'line-1', bookID: 'Birthdayboy_story', priceAtPurchase: 39, quantity: 1, book: { price: 999 }, personalization: {} }
const component = type => props => ({ type, props })
const isReadOnlyRequest = call => call.method === 'GET' ||
  (call.method === 'POST' && ['/api/checkout/quote', '/api/checkout/shipping-quote'].includes(call.path))

function checkoutFixture({ originalPdf = false, originalEdition = originalPdf, rows = [item], delayed = false, status = 200, itemsStatus = 200, rejectItems = false, deferItems = false, signedIn = true, authResolved = true, withItem = true, search = '?orderId=order-1&step=payment&source=cart#resume', draft, mergeFailed = false, healOnRetry = true, onPayment, onQuote, onQuantity, onShipping, onAddressSave, onCancel, onStart } = {}) {
  const runtime = customerRuntime(), calls = [], pending = deferred(), retryCalls = [], quantityCalls = []
  let currentOrder = order(), responseStatus = status
  runtime.react.Suspense = ({ children }) => children
  runtime.window.location = { ...runtime.window.location, href: 'https://fixture.test/checkout' + search, pathname: '/checkout', search: new URL('https://fixture.test/checkout' + search).search, hash: new URL('https://fixture.test/checkout' + search).hash }
  runtime.window.history = { state: {}, replaceState(_state, _unused, url) {
    const next = new URL(url, 'https://fixture.test'); Object.assign(runtime.window.location, { href: next.href, search: next.search, hash: next.hash })
  } }
  if (draft !== null) {
    runtime.localStorage.setItem('ymi_checkout_form', typeof draft === 'string' ? draft : JSON.stringify(draft ?? { ...empty, country: 'US', addressLine1: 'Wrong browser draft' }))
  }
  runtime.localStorage.setItem('ymi_discount_code', 'LAST_CACHED_CODE')
  const context = {
    user: signedIn ? { customerId: 'customer-1', email: address.email } : null,
    cart: [], cartFormats: { blocked: () => false }, checkoutItems: withItem ? rows : [], checkoutLoadError: null, checkoutEmail: '', isAuthResolved: authResolved, displayCurrency: 'USD',
    setCheckoutEmail(value) { context.checkoutEmail = value },
    hydrateCheckoutItems(rows) { context.checkoutItems = rows; context.checkoutLoadError = null },
    registerCheckoutRemoval(fn) { context.miniRemove=fn; return ()=>{context.miniRemove=null} },
    reconcileCartItemPrices() {}, prepareCheckout() {}, addToCheckout() {}, removeFromCheckout() {},
    openLoginModal() {}, updateCheckoutQuantity(...args) { quantityCalls.push(args); return onQuantity?.(...args) ?? Promise.resolve(true) }, setDisplayCurrency(currency) { context.displayCurrency = currency },
    customerMergeFailed: mergeFailed,
    retryCustomerMerge: async () => { retryCalls.push('retry'); if (healOnRetry) context.customerMergeFailed = false; return context.customerMergeFailed !== true },
  }
  const fetch = async (url, options = {}) => {
    const path = String(url); calls.push({ path, method: options.method ?? 'GET', body: options.body ? JSON.parse(options.body) : null, keepalive: options.keepalive })
    if (path === '/api/cart' && options.method==='DELETE') return Response.json({ok:true})
    if (path === '/api/orders/cancel') return onCancel?.() ?? Response.json({ ok: true })
    if (path === '/api/orders/start') return onStart?.(JSON.parse(options.body)) ?? Response.json({ orderId: 'order-1', items: [] })
    if (path.startsWith('/api/orders/')) {
      if (delayed) await pending.promise
      return Response.json(responseStatus === 200 ? { order: currentOrder } : { error: 'unavailable' }, { status: responseStatus })
    }
    if (path.startsWith('/api/cart?orderId=')) {
      if (rejectItems) throw Error('Cart transport unavailable')
      if (deferItems) await new Promise(() => {})
      return Response.json({ originalEdition, originalPdf, items: itemsStatus === 200 ? rows : [] }, { status: itemsStatus })
    }
    if (path.startsWith('/api/cart?ids=')) return Response.json({ items: [item] })
    if (path === '/api/checkout/vouchers') return Response.json({ active: [] })
    if (path === '/api/user/addresses') return onAddressSave?.() ?? Response.json({ saved: true })
    if (path === '/api/checkout/shipping-quote') {
      return onShipping?.(JSON.parse(options.body).shippingAddress) ?? shippingResponse(currentOrder.shipping_amount_usd)
    }
    if (path === '/api/checkout/quote') {
      const body = JSON.parse(options.body)
      return onQuote?.(body) ?? Response.json({ quote: { currency: body.currency, totalMinor: 3900, subtotalUsd: 39,
        productDiscountUsd: 5, shippingDiscountUsd: Math.min(3, currentOrder.shipping_amount_usd), multiBookDiscountUsd: 0, shippingAmountUsd: currentOrder.shipping_amount_usd, originalShippingAmountUsd: 20 } })
    }
    if (path === '/api/checkout/session') return onPayment?.(JSON.parse(options.body)) ?? Response.json({ url: 'https://checkout.example.test/session' })
    if (path.startsWith('/api/checkout/apply-')) return Response.json({ ok: true, code: options.body ? JSON.parse(options.body).code : undefined, ...summary })
    throw Error('Unexpected fixture request: ' + path)
  }
  const shipping = runtime.load('app/checkout/useCheckoutShippingQuote.ts', {}, { fetch })
  const Page = runtime.load('app/checkout/page.tsx', {
    'next/navigation': { useRouter: () => ({ push() {}, replace(url) { runtime.replacement = url } }), useSearchParams: () => new URLSearchParams(runtime.window.location.search) },
    'next/dynamic': { __esModule: true, default: () => component('dynamic') },
    '@/contexts/GlobalContext': { useGlobalContext: () => context },
    '@/lib/useI18n': { useI18n: () => ({ t: translate }) },
    './useCheckoutShippingQuote': shipping,
    './AddressFormSection': { AddressFormSection: component('address-form') },
    './CheckoutContactSection': { CheckoutContactSection: component('contact-form') },
    './CheckoutItemsSection': { CheckoutItemsSection: component('items') },
    './CheckoutSummaryPanel': { CheckoutSummaryPanel: component('summary') },
    './CurrencyPicker': { CurrencyPicker: component('currency') },
    './DiscountSection': { DiscountSection: component('discount') },
    './PaymentActions': { PaymentActions: component('payment'), MobilePaymentBar: component('mobile-payment') },
    '@/lib/published-legal-content-client': { fetchPublishedLegalContentSnapshot() { throw Error('Unexpected policy fetch') } },
    '@/lib/customize-access-client': { canEnterCustomize: async () => true },
    '@/lib/tracking-policy': { countTrackingItems: () => 1, resolveTrackingFormat: () => 'voice', emitYmiTrackingEvent() {} },
  }, { fetch, process: { env: { NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'fixture-public-key' } } }).default
  runtime.mount(Page, {})
  return { runtime, calls, context, pending, retryCalls, quantityCalls, node: type => uiNodes(runtime.tree).find(n => n.type === type),
    set order(value) { currentOrder = value }, set status(value) { responseStatus = value } }
}
async function removeLine(h, id) {
  const saved = h.node('items').props.onRemoveItem(id)
  h.runtime.advance(120)
  return saved
}
function translate(key) { return key }
function shippingResponse(amountUsd = 8) {
  return Response.json({ available: true, selectedMethod: 'speedy', options: [{ methodCode: 'speedy', methodName: 'Speedy', amountUsd, snapshot }] })
}
async function settleCheckout(h) {
  await h.runtime.flush()
  h.runtime.advance(500); await h.runtime.flush()
  h.runtime.advance(250); await h.runtime.flush()
}

test('Stripe cancel/full reload waits for complete order,items,quote and both discount slots without writes', async () => {
  const h = checkoutFixture({ delayed: true }); await h.runtime.flush()
  assert.ok(uiNodes(h.runtime.tree).some(n => n.props?.['data-checkout-loading-shell']))
  assert.equal(h.node('address-form'), undefined); assert.equal(h.node('discount'), undefined)
  h.pending.resolve(); await settleCheckout(h)
  const discounts = h.node('discount').props
  assert.equal(discounts.appliedProductCode, 'BOOK5'); assert.equal(discounts.appliedShippingCode, 'SHIP3')
  assert.equal(discounts.discountTotalUsd, 5); assert.equal(discounts.shippingDiscountTotalUsd, 3)
  assert.equal(discounts.allowAutoApply, false)
  assert.equal(h.node('summary').props.shippingAmountUsd, 8)
  assert.equal(h.node('summary').props.shippingRateSnapshot.originalShippingAmountUsd, 20)
  assert.equal(h.node('summary').props.formattedTotal, '$39.00') // 39 - 5 + 8 - 3
  const back = uiNodes(h.runtime.tree).find(n => n.type === 'button' && uiText(n) === 'checkout.backToAddress')
  back.props.onClick(); await h.runtime.flush()
  assert.equal(h.node('address-form').props.form.addressLine1, address.addressLine1)
  assert.equal(h.node('address-form').props.shippingQuote.selectedMethod, 'speedy')
  assert.equal(h.runtime.window.location.search, '?orderId=order-1&source=cart')
  assert.equal(h.runtime.window.location.hash, '#resume')
  assert.ok(h.calls.every(isReadOnlyRequest))
  h.runtime.unmount()
})

test('guest return preserves the same saved state without applying a cached code', async () => {
  const h = checkoutFixture({ signedIn: false }); await h.runtime.flush()
  assert.equal(h.node('discount').props.appliedProductCode, 'BOOK5')
  assert.equal(h.node('discount').props.appliedShippingCode, 'SHIP3')
  assert.equal(h.node('payment').props.contactEmail, 'reader@example.test')
  assert.equal(h.node('payment').props.isSignedIn, false)
  assert.ok(h.calls.every(isReadOnlyRequest)); h.runtime.unmount()
})

test('fresh checkout shows contact, delivery and summary together and quotes only after the details are valid', async () => {
  const h = checkoutFixture({ search: '', draft: null }); await h.runtime.flush()
  assert.ok(h.node('contact-form')); assert.ok(h.node('address-form')); assert.ok(h.node('summary'))
  assert.equal(h.node('payment').props.canPay, false)
  h.node('contact-form').props.onFormChange({ email: address.email })
  await settleCheckout(h)
  assert.equal(h.calls.filter(call => call.path === '/api/checkout/quote').length, 0)
  const { email, ...delivery } = address
  h.node('address-form').props.onFormChange(delivery)
  await settleCheckout(h)
  assert.equal(h.node('contact-form').props.form.email, email)
  assert.equal(h.node('address-form').props.form.addressLine1, address.addressLine1)
  assert.equal(h.node('address-form').props.shippingQuote.selectedMethod, 'speedy')
  assert.equal(h.node('discount').props.allowAutoApply, true)
  assert.equal(h.node('discount').props.canApply, true)
  assert.equal(h.calls.filter(call => call.path === '/api/orders/start').length, 1)
  assert.equal(h.calls.filter(call => call.path === '/api/checkout/session').length, 0)
  h.runtime.unmount()
})

test('failed restore stays an explicit error; only user Retry reloads and exposes payment', async () => {
  const h = checkoutFixture({ status: 503 }); await h.runtime.flush()
  assert.match(uiText(h.runtime.tree), /Unable to restore checkout/)
  assert.equal(h.node('payment'), undefined); assert.equal(h.node('address-form'), undefined)
  const count = h.calls.length; h.runtime.advance(300000); await h.runtime.flush(); assert.equal(h.calls.length, count)
  h.status = 200
  uiNodes(h.runtime.tree).find(n => n.type === 'button' && uiText(n) === 'common.retry').props.onClick()
  await h.runtime.flush(); assert.ok(h.node('payment')); assert.ok(h.calls.every(isReadOnlyRequest))
  h.runtime.unmount()
})

test('paid,production,shipped and delivered returns show the order link without Retry,even if ordered-item transport fails', async () => {
  for (const state of ['paid', 'production', 'shipped', 'delivered']) {
    const h = checkoutFixture({ delayed: true, rejectItems: true })
    h.order = { order_id: 'order-1', order_status: state } // no unpaid-only discounts or quote
    h.pending.resolve(); await h.runtime.flush()
    assert.match(uiText(h.runtime.tree), /This order has been paid\./)
    assert.ok(uiNodes(h.runtime.tree).some(n => n.type === 'a' && n.props.href === '/orders/order-1'))
    assert.ok(!uiNodes(h.runtime.tree).some(n => n.type === 'button' && uiText(n) === 'common.retry'))
    assert.equal(h.node('address-form'), undefined); assert.equal(h.node('payment'), undefined)
    assert.ok(h.calls.every(isReadOnlyRequest))
    assert.equal(h.calls.filter(call => call.path.startsWith('/api/orders/')).length, 1)
    h.runtime.unmount()
  }
})

test('a known paid return does not wait for an unrelated ordered-cart read to finish', async () => {
  const h = checkoutFixture({ delayed: true, deferItems: true })
  h.order = { order_id: 'order-1', order_status: 'paid' }
  h.pending.resolve(); await h.runtime.flush()
  assert.match(uiText(h.runtime.tree), /This order has been paid\./)
  assert.ok(!uiNodes(h.runtime.tree).some(n => n.props?.['data-checkout-loading-shell']))
  h.runtime.unmount()
})

test('cancelled,expired and other closed returns show cart link without Retry or payment actions', async () => {
  for (const state of ['cancelled', 'expired', 'refunded']) {
    const h = checkoutFixture({ delayed: true, itemsStatus: 503 })
    h.order = { order_id: 'order-1', order_status: state }
    h.pending.resolve(); await h.runtime.flush()
    assert.match(uiText(h.runtime.tree), /This checkout is closed\./)
    assert.ok(uiNodes(h.runtime.tree).some(n => n.type === 'a' && n.props.href === '/cart'))
    assert.ok(!uiNodes(h.runtime.tree).some(n => n.type === 'button' && uiText(n) === 'common.retry'))
    assert.equal(h.node('payment'), undefined); assert.equal(h.node('discount'), undefined)
    assert.ok(h.calls.every(isReadOnlyRequest)); h.runtime.unmount()
  }
})

test('an unpaid cart-read failure or unreadable order status remains a real read error with user Retry', async () => {
  for (const malformedOrder of [false, true]) {
    const h = checkoutFixture({ delayed: true, itemsStatus: malformedOrder ? 200 : 503 })
    if (malformedOrder) h.order = { order_id: 'order-1' }
    h.pending.resolve(); await h.runtime.flush()
    assert.match(uiText(h.runtime.tree), /Unable to restore checkout/)
    assert.ok(uiNodes(h.runtime.tree).some(n => n.type === 'button' && uiText(n) === 'common.retry'))
    assert.ok(!uiNodes(h.runtime.tree).some(n => n.type === 'a'))
    h.runtime.unmount()
  }
})

test('bfcache return clears redirect busy state and performs one read-only recovery; normal pageshow does nothing', async () => {
  const h = checkoutFixture(); await settleCheckout(h)
  h.node('payment').props.onPlaceOrder(); await h.runtime.flush()
  assert.equal(h.runtime.navigations.length, 1)
  assert.match(h.runtime.window.location.search, /orderId=order-1/)
  const writes = h.calls.filter(call => !isReadOnlyRequest(call)).length
  const reads = h.calls.filter(call => call.path.startsWith('/api/orders/')).length
  h.runtime.window.dispatch('pageshow', { persisted: false }); await h.runtime.flush()
  assert.equal(h.calls.filter(call => call.path.startsWith('/api/orders/')).length, reads)
  h.runtime.window.dispatch('pageshow', { persisted: true }); await h.runtime.flush()
  assert.equal(h.node('payment').props.isPlacingOrder, false)
  assert.equal(h.calls.filter(call => call.path.startsWith('/api/orders/')).length, reads + 1)
  assert.equal(h.calls.filter(call => !isReadOnlyRequest(call)).length, writes)
  h.runtime.unmount()
})

test('zero-priced saved shipping is restored; incomplete quotes return to address without a promo write', async () => {
  const h = checkoutFixture({ delayed: true }); h.order = { ...order(), shipping_amount_usd: 0 }
  h.pending.resolve(); await h.runtime.flush(); assert.equal(h.node('summary').props.shippingAmountUsd, 0); assert.ok(h.node('payment'))
  h.runtime.unmount()
  const missing = checkoutFixture({ delayed: true }); missing.order = { ...order(), shipping_method: null, shipping_rate_snapshot: null }
  missing.pending.resolve(); await missing.runtime.flush(); assert.ok(missing.node('address-form')); assert.equal(missing.node('payment').props.canPay, false)
  assert.ok(missing.calls.every(isReadOnlyRequest)); missing.runtime.unmount()
})

test('an abandoned restore cannot update checkout after unmount', async () => {
  const h = checkoutFixture({ delayed: true }); await h.runtime.flush(); h.runtime.unmount()
  h.pending.resolve(); await h.runtime.flush(); assert.equal(h.runtime.lateWrites, 0)
})

test('changing the order during a delayed restore discards the previous response', async () => {
  const h = checkoutFixture({ delayed: true }); await h.runtime.flush()
  h.order = { ...order(), order_id: 'order-2', shipping_address: { ...address, addressLine1: '2 Other Street' } }
  h.runtime.window.location.search = '?orderId=order-2&step=payment'
  h.runtime.render(); h.pending.resolve(); await h.runtime.flush()
  assert.equal(h.node('discount').props.orderId, 'order-2')
  uiNodes(h.runtime.tree).find(n => n.type === 'button' && uiText(n) === 'checkout.backToAddress').props.onClick()
  await h.runtime.flush(); assert.equal(h.node('address-form').props.form.addressLine1, '2 Other Street')
  h.runtime.unmount()
})

test('the page is the single draft owner: a fresh checkout hydrates a valid browser draft, and blocked or malformed storage is tolerated', async () => {
  for (const draft of [JSON.stringify(address), '{broken', 'blocked']) {
    const h = checkoutFixture({ search: '', draft })
    if (draft === 'blocked') h.runtime.localStorage.getItem = () => { throw Error('Storage blocked') }
    await h.runtime.flush()
    assert.equal(h.node('contact-form').props.form.addressLine1, draft.startsWith('{"') ? '1 Example Street' : '')
    h.runtime.unmount()
  }
})

test('the first passive commit cannot overwrite a saved address draft before hydration renders', async () => {
  const h = checkoutFixture({ search: '', draft: JSON.stringify(address) })
  await h.runtime.flush()
  const saved = JSON.parse(h.runtime.localStorage.getItem('ymi_checkout_form'))
  assert.equal(saved.country, 'HK')
  assert.equal(saved.addressLine1, '1 Example Street')
  h.runtime.unmount()
})

test('a restored order wins over a stale browser draft, and tax identifiers are not persisted', async () => {
  const h = checkoutFixture({ delayed: true })
  h.order = { ...order(), shipping_address: { ...address, vatNumber: 'private-id' } }
  h.pending.resolve(); await h.runtime.flush()
  assert.equal(h.node('payment').props.contactEmail, 'reader@example.test')
  const saved = JSON.parse(h.runtime.localStorage.getItem('ymi_checkout_form'))
  assert.equal(saved.country, 'HK')
  assert.equal(saved.addressLine1, '1 Example Street')
  assert.equal(saved.vatNumber, '')
  h.runtime.unmount()
})

test('a pending or failed order restore never overwrites the saved browser draft', async () => {
  const pendingRestore = checkoutFixture({ delayed: true, draft: JSON.stringify(address) })
  await pendingRestore.runtime.flush()
  assert.equal(JSON.parse(pendingRestore.runtime.localStorage.getItem('ymi_checkout_form')).addressLine1, '1 Example Street')
  pendingRestore.runtime.unmount()
  const failedRestore = checkoutFixture({ status: 503, draft: JSON.stringify(address) })
  await failedRestore.runtime.flush()
  assert.match(uiText(failedRestore.runtime.tree), /Unable to restore checkout/)
  assert.equal(JSON.parse(failedRestore.runtime.localStorage.getItem('ymi_checkout_form')).addressLine1, '1 Example Street')
  failedRestore.runtime.unmount()
})

test('restore fills order-empty fields from the browser draft while order data and tax-field exclusion win', async () => {
  const draft = JSON.stringify({ ...empty, firstName: 'Drafty', addressLine1: 'Wrong browser draft', vatNumber: 'DRAFT-VAT' })
  const h = checkoutFixture({ delayed: true, draft })
  h.order = { ...order(), shipping_address: { ...address, firstName: '', vatNumber: '' } }
  h.pending.resolve(); await h.runtime.flush()
  const saved = JSON.parse(h.runtime.localStorage.getItem('ymi_checkout_form'))
  assert.equal(saved.firstName, 'Drafty') // order left it empty; draft refills
  assert.equal(saved.addressLine1, '1 Example Street') // order data wins over the draft
  assert.equal(saved.country, 'HK')
  assert.equal(saved.vatNumber, '') // tax identifiers are never re-injected
  h.runtime.unmount()
})

test('a restore retry re-captures the current browser draft instead of the first attempt', async () => {
  const h = checkoutFixture({ status: 503, draft: JSON.stringify({ ...empty, firstName: 'DraftA' }) })
  await h.runtime.flush()
  assert.match(uiText(h.runtime.tree), /Unable to restore checkout/)
  h.runtime.localStorage.setItem('ymi_checkout_form', JSON.stringify({ ...empty, firstName: 'DraftB' }))
  h.status = 200
  h.order = { ...order(), shipping_address: { ...address, firstName: '' } }
  uiNodes(h.runtime.tree).find(n => n.type === 'button' && uiText(n) === 'common.retry').props.onClick()
  await h.runtime.flush()
  const saved = JSON.parse(h.runtime.localStorage.getItem('ymi_checkout_form'))
  assert.equal(saved.firstName, 'DraftB')
  h.runtime.unmount()
})

test('mergeRestoredFormWithDraft keeps order values, fills only empty fields and blocks tax identifiers', async () => {
  const { mergeRestoredFormWithDraft } = loadUi('src/lib/checkout-restoration.ts', {})
  const orderForm = { ...empty, firstName: ' Order ', addressLine1: '1 Example Street', country: 'HK' }
  const draft = { firstName: 'Drafty', lastName: '  Draft Last  ', vatNumber: 'DRAFT-VAT', eoriNumber: 'DRAFT-EORI', iossNumber: 'DRAFT-IOSS', country: 'US' }
  const merged = mergeRestoredFormWithDraft(orderForm, draft)
  assert.equal(merged.firstName, ' Order ') // non-empty order value kept verbatim
  assert.equal(merged.addressLine1, '1 Example Street')
  assert.equal(merged.country, 'HK')
  assert.equal(merged.lastName, 'Draft Last') // trimmed draft fills an empty field
  assert.equal(merged.vatNumber, '')
  assert.equal(merged.eoriNumber, '')
  assert.equal(merged.iossNumber, '')
  assert.equal(mergeRestoredFormWithDraft(orderForm, null), orderForm)
  assert.equal(mergeRestoredFormWithDraft(orderForm, { lastName: '   ' }).lastName, '') // whitespace-only draft ignored
})

test('an unresolved cached session stays guest until Supabase resolves it', async () => {
  const walkToPayment = async (h, expectedCustomerId) => {
    await h.runtime.flush()
    assert.equal(h.node('contact-form').props.userCustomerId, expectedCustomerId)
    h.node('contact-form').props.onFormChange({ email: address.email }); await h.runtime.flush()
    assert.equal(h.node('address-form').props.userCustomerId, expectedCustomerId)
    h.node('address-form').props.onFormChange(address); await settleCheckout(h)
  }
  const unresolved = checkoutFixture({ search: '', authResolved: false })
  await walkToPayment(unresolved, null)
  assert.equal(unresolved.node('payment').props.isSignedIn, false)
  assert.equal(unresolved.node('payment').props.accountEmail, null)
  assert.equal(unresolved.node('discount').props.isSignedIn, false)
  // Every checkout action sends guest ownership while the session is unresolved.
  assert.equal(await unresolved.node('discount').props.onApplyDiscountCode('BOOK5'), true)
  assert.equal(unresolved.calls.find(call => call.path === '/api/checkout/apply-promo-code').body.customerId, null)
  // The voucher guard refuses account-only discounts without a resolved session.
  assert.equal(await unresolved.node('discount').props.onApplyRewardVoucher('voucher-1'), false)
  assert.ok(!unresolved.calls.some(call => call.path === '/api/checkout/apply-voucher'))
  unresolved.node('payment').props.onPlaceOrder(); await unresolved.runtime.flush()
  const guestSession = unresolved.calls.find(call => call.path === '/api/checkout/session')
  assert.equal(guestSession.body.isGuest, true)
  assert.equal(guestSession.body.customerId, null)
  assert.equal(unresolved.calls.find(call => call.path === '/api/orders/start').body.customerId, null)
  unresolved.runtime.unmount()

  const resolved = checkoutFixture({ search: '', authResolved: true })
  await walkToPayment(resolved, 'customer-1')
  assert.equal(resolved.node('payment').props.isSignedIn, true)
  assert.equal(resolved.node('payment').props.accountEmail, 'reader@example.test')
  assert.equal(await resolved.node('discount').props.onApplyDiscountCode('BOOK5'), true)
  assert.equal(resolved.calls.find(call => call.path === '/api/checkout/apply-promo-code').body.customerId, 'customer-1')
  assert.equal(await resolved.node('discount').props.onApplyRewardVoucher('voucher-1'), true)
  assert.ok(resolved.calls.some(call => call.path === '/api/checkout/apply-voucher'))
  resolved.node('payment').props.onPlaceOrder(); await resolved.runtime.flush()
  const authSession = resolved.calls.find(call => call.path === '/api/checkout/session')
  assert.equal(authSession.body.isGuest, false)
  assert.equal(authSession.body.customerId, 'customer-1')
  assert.equal(resolved.calls.find(call => call.path === '/api/orders/start').body.customerId, 'customer-1')
  resolved.runtime.unmount()

  // Item removal carries the resolved ownership too (cancel ends the order, so it runs on its own fixtures).
  for (const [authResolved, expectedCustomerId] of [[false, null], [true, 'customer-1']]) {
    const h = checkoutFixture({ search: '', authResolved })
    await walkToPayment(h, expectedCustomerId)
    assert.equal(await removeLine(h, 'line-1'), true)
    assert.equal(h.calls.find(call => call.path === '/api/orders/cancel').body.customerId, expectedCustomerId)
    h.runtime.unmount()
  }
})

test('selected-id cart prefetch carries no stale identity before the session resolves', async () => {
  const unresolved = checkoutFixture({ search: '?ids=line-1', withItem: false, authResolved: false })
  await unresolved.runtime.flush()
  const guestPrefetch = unresolved.calls.find(call => call.path.startsWith('/api/cart?ids='))
  assert.ok(guestPrefetch)
  assert.equal(guestPrefetch.path.includes('customerId'), false)
  unresolved.runtime.unmount()

  const resolved = checkoutFixture({ search: '?ids=line-1', withItem: false, authResolved: true })
  await resolved.runtime.flush()
  const authPrefetch = resolved.calls.find(call => call.path.startsWith('/api/cart?ids='))
  assert.ok(authPrefetch)
  assert.ok(authPrefetch.path.includes('customerId=customer-1'))
  resolved.runtime.unmount()
})

test('editing a rated address blocks payment immediately and ignores an out-of-order shipping response', async () => {
  const first = deferred(), middle = deferred()
  const h = checkoutFixture({ onShipping: input => input.zip === '999077' ? middle.promise :
    input.zip === '000000' ? first.promise : shippingResponse() })
  await settleCheckout(h)
  assert.equal(h.node('payment').props.canPay, true)
  h.node('address-form').props.onFormChange({ zip: '999077' })
  await h.runtime.flush()
  assert.equal(h.node('address-form').props.shippingQuote.status, 'loading')
  assert.equal(h.node('payment').props.canPay, false)
  await settleCheckout(h)
  h.node('address-form').props.onFormChange({ zip: '222222' })
  await settleCheckout(h)
  assert.equal(h.node('payment').props.canPay, true)
  first.resolve(shippingResponse(77)); middle.resolve(shippingResponse(99))
  await h.runtime.flush()
  assert.equal(h.node('address-form').props.shippingQuote.options[0].amountUsd, 8)
  assert.equal(h.calls.filter(call => call.path === '/api/checkout/quote').at(-1).body.shippingAddress.zip, '222222')
  h.runtime.unmount()
})

function discountFixture(overrides = {}) {
  const runtime = customerRuntime(); runtime.react.memo = fn => fn
  runtime.localStorage.setItem('ymi_discount_code', 'LAST_CODE')
  const calls = []
  const props = { isOpen: true, onToggleOpen() {}, t: translate, isSignedIn: false, orderId: 'order-1',
    canApply: true, allowAutoApply: false, incomingDiscountCode: '', appliedDiscountCode: null,
    selectedRewardVoucherId: null, selectedRewardVoucherName: null, appliedProductDiscountInstrumentId: null,
    appliedShippingDiscountInstrumentId: null, appliedProductCode: null, appliedShippingCode: null,
    discountTotalUsd: 0, shippingDiscountTotalUsd: 0, formattedDiscount: '$5.00', formattedShippingDiscount: '$3.00',
    discountSummaryLabel: '', isApplyingDiscount: false, discountError: '', setDiscountError() {}, rewardVouchers: [],
    isRewardVouchersLoading: false, onApplyDiscountCode: async code => { calls.push(code); return true },
    onApplyRewardVoucher: async () => true, onClearAppliedDiscount: async () => true, ...overrides }
  const Component = runtime.load('app/checkout/DiscountSection.tsx', { '@/components/Button': { Button: 'button' } }).DiscountSection
  runtime.mount(Component, props); return { runtime, calls, props }
}

test('returning order never autoapplies the single cached code,even when both slots are empty', async () => {
  const h = discountFixture(); await h.runtime.flush(); assert.deepEqual(h.calls, []); h.runtime.unmount()
})
test('new checkout keeps cached-code autoapply,once,and only after shipping is available', async () => {
  const h = discountFixture({ allowAutoApply: true, canApply: false }); await h.runtime.flush(); assert.deepEqual(h.calls, [])
  h.runtime.update({ ...h.props, canApply: true }); await h.runtime.flush(); assert.deepEqual(h.calls, ['LAST_CODE'])
  h.runtime.render(); await h.runtime.flush(); assert.equal(h.calls.length, 1); h.runtime.unmount()
})
test('both restored discount chips show their own code and own amount', async () => {
  const h = discountFixture({ appliedProductCode: 'BOOK5', appliedShippingCode: 'SHIP3', discountTotalUsd: 5, shippingDiscountTotalUsd: 3 })
  await h.runtime.flush()
  const text = uiText(h.runtime.tree); assert.match(text, /BOOK5.*-\$5.00/); assert.match(text, /SHIP3.*-\$3.00/)
  assert.deepEqual(h.calls, []); h.runtime.unmount()
})

test('a shipping voucher beside a product code uses its own amount in the voucher summary', async () => {
  const h = discountFixture({ isSignedIn: true, appliedProductCode: 'BOOK5', appliedShippingCode: 'Shipping reward',
    appliedProductDiscountInstrumentId: 'product', appliedShippingDiscountInstrumentId: 'shipping',
    selectedRewardVoucherId: 'shipping', selectedRewardVoucherName: 'Shipping reward', rewardVouchers: [{ instrumentId: 'shipping', name: 'Shipping reward', label: '' }],
    discountTotalUsd: 5, shippingDiscountTotalUsd: 3 })
  await h.runtime.flush()
  const text = uiText(h.runtime.tree); assert.match(text, /Shipping reward.*-\$3.00/)
  assert.equal(text.match(/-\$5.00/g)?.length, 1); h.runtime.unmount()
})

test('discount header omits estimated amounts while preserving voucher eligibility and applied savings', async () => {
  const voucher = { instrumentId: 'gift', name: 'Gift', effectType: 'fixed_amount', effectConfig: { amount_usd: 8 }, minimumOrderAmountUsd: 2 }
  const h = discountFixture({ isOpen: false, isSignedIn: true, currency: 'USD', quotedSubtotalUsd: 5,
    hasPhysicalBooks: false, rewardVouchers: [voucher], t: (key, vars) => [key, vars?.amount].filter(Boolean).join(' ') })
  const read = async changes => {
    h.runtime.update({ ...h.props, ...changes })
    await h.runtime.flush()
    return uiText(h.runtime.tree)
  }
  for (const currency of ['USD','HKD']) {
    for (const isOpen of [false,true]) {
      const text = await read({ currency, isOpen })
      assert.match(text, /checkout.discountWithVouchers/)
      assert.doesNotMatch(text, /checkout.voucherValueHint|checkout.voucherAvailable|Up to .* off/)
    }
  }
  assert.match(await read({ quotedSubtotalUsd: undefined }), /checkout.voucherAvailable/)
  assert.doesNotMatch(await read({ quotedSubtotalUsd: 1 }), /checkout.voucherValueHint|checkout.voucherAvailable/)
  assert.doesNotMatch(await read({ isSignedIn: false }), /checkout.voucherValueHint|checkout.voucherAvailable/)
  assert.doesNotMatch(await read({ rewardVouchers: [{ ...voucher, effectType: 'free_shipping' }] }), /checkout.voucherAvailable/)
  const physical = { ...voucher, effectType: 'book_format_price', effectConfig: { scope: 'one_book' } }
  assert.doesNotMatch(await read({ rewardVouchers: [physical] }), /checkout.voucherAvailable/)
  await read({ isOpen: true, rewardVouchers: [physical] })
  const option = () => uiNodes(h.runtime.tree).find(n => n.type === 'option' && n.props.value === physical.instrumentId)
  assert.equal(option().props.disabled, true)
  await read({ isOpen: true, hasPhysicalBooks: true, rewardVouchers: [physical] })
  assert.equal(option().props.disabled, false)
  assert.match(await read({ hasPhysicalBooks: true, rewardVouchers: [physical] }), /checkout.voucherAvailable/)
  assert.match(await read({ appliedProductDiscountInstrumentId: 'gift', appliedSavingsUsd: 4 }), /checkout.voucherSaved \$4.00/)
  assert.deepEqual(h.calls, [])
  h.runtime.unmount()
})

test('successful manual promo save stays successful when optional browser caching is blocked', async () => {
  const h = checkoutFixture(); await h.runtime.flush()
  h.runtime.localStorage.setItem = () => { throw Error('Storage blocked') }
  assert.equal(await h.node('discount').props.onApplyDiscountCode('BOOK5'), true)
  await h.runtime.flush(); assert.equal(h.node('discount').props.appliedShippingCode, 'SHIP3')
  h.runtime.unmount()
})

test('server rejects an unhydrated shipping tuple before any update;valid zero quotes and DB errors remain distinct', async () => {
  const writes = []; let fail = false
  const helper = loadUi('src/lib/checkout-shipping-context.ts', { 'server-only': {}, '@/lib/supabaseAdmin': { supabaseAdmin: {
    from() { const query = { update(value) { writes.push(value); return query }, eq() { return query }, then(resolve) { return Promise.resolve({ error: fail ? { message: 'fixture' } : null }).then(resolve) } }; return query },
  } } })
  await assert.rejects(helper.updateUnpaidOrderShippingContext('order-1', { shippingAmountUsd: 0, shippingMethod: null, shippingRateSnapshot: null, shippingZoneCode: '' }), /complete your shipping/)
  assert.equal(writes.length, 0)
  await helper.updateUnpaidOrderShippingContext('order-1', {}) // existing context unchanged
  assert.equal(writes.length, 0)
  const valid = { shippingAmountUsd: 0, shippingMethod: 'speedy', shippingRateSnapshot: snapshot, shippingZoneCode: 'HK' }
  await helper.updateUnpaidOrderShippingContext('order-1', valid); assert.equal(writes[0].shipping_amount_usd, 0)
  fail = true; await assert.rejects(helper.updateUnpaidOrderShippingContext('order-1', valid), /Failed to save/)
})

test('an incomplete customer merge pauses ownership writes behind a banner while retries fail', async () => {
  const h = checkoutFixture({ mergeFailed: true, healOnRetry: false }); await h.runtime.flush()
  const banner = () => uiNodes(h.runtime.tree).find(n => n.props?.role === 'alert' && uiText(n).includes('checkout.accountLinkPaused'))
  assert.ok(banner(), 'merge banner is visible')
  const posts = () => h.calls.filter(c => c.method === 'POST').length
  const before = posts()
  await h.node('discount').props.onApplyDiscountCode('NEWCODE'); await h.runtime.flush()
  assert.equal(posts(), before, 'discount apply is gated while the merge is incomplete')
  const bannerRetry = uiNodes(banner()).find(n => n.type === 'button')
  await bannerRetry.props.onClick(); await h.runtime.flush()
  assert.equal(h.retryCalls.length, 1, 'banner retry runs the shared merge retry')
  assert.ok(banner(), 'banner stays while the retry keeps failing')
  await h.node('payment').props.onPlaceOrder(); await h.runtime.flush()
  assert.equal(h.retryCalls.length, 2, 'payment triggers the inline merge retry instead of charging')
  assert.ok(!h.calls.some(c => c.path === '/api/checkout/session' && c.method === 'POST'), 'no Stripe session while the merge is incomplete')
  h.runtime.unmount()
})

test('a focus-return retry heals the merge: banner clears, writes reopen and no payment fires without intent', async () => {
  const h = checkoutFixture({ mergeFailed: true }); await h.runtime.flush()
  const banner = () => uiNodes(h.runtime.tree).find(n => n.props?.role === 'alert' && uiText(n).includes('checkout.accountLinkPaused'))
  assert.ok(banner(), 'merge banner is visible before focus')
  h.runtime.window.dispatch('focus'); await h.runtime.flush()
  assert.equal(h.retryCalls.length, 1, 'focus return runs the merge retry once')
  assert.ok(!banner(), 'banner clears after a successful retry')
  assert.ok(!h.calls.some(c => c.path === '/api/checkout/session' && c.method === 'POST'), 'a bare focus heal never starts payment on its own')
  const before = h.calls.filter(c => c.method === 'POST').length
  await h.node('discount').props.onApplyDiscountCode('NEWCODE'); await h.runtime.flush()
  assert.ok(h.calls.filter(c => c.method === 'POST').length > before, 'writes reopen after the merge heals')
  h.runtime.unmount()
})

test('quantity changes are gated too: zero requests and zero local mutation while the merge is incomplete', async () => {
  const h = checkoutFixture({ mergeFailed: true, healOnRetry: false }); await h.runtime.flush()
  const before = h.calls.filter(c => c.method !== 'GET').length
  h.node('items').props.onQuantityChange('line-1', 3); await h.runtime.flush()
  assert.equal(h.quantityCalls.length, 0, 'no local quantity mutation while gated')
  assert.equal(h.calls.filter(c => c.method !== 'GET').length, before, 'no quantity PATCH while gated')
  h.context.customerMergeFailed = false; h.runtime.render(); await h.runtime.flush()
  h.node('items').props.onQuantityChange('line-1', 3); await h.runtime.flush()
  assert.equal(h.quantityCalls.length, 1, 'quantity changes resume after the merge heals')
  h.runtime.unmount()
})


test('payment updates both visible totals after a price change and waits for a second click', async () => {
  const h = checkoutFixture({ onPayment: body => body.expectedTotalMinor === 3900
    ? Response.json({ code: 'checkout_quote_changed', quote: { currency: 'USD', totalMinor: 4100,
      subtotalUsd: 39, productDiscountUsd: 5, shippingDiscountUsd: 3, multiBookDiscountUsd: 0, shippingAmountUsd: 10, originalShippingAmountUsd: 25 } }, { status: 409 })
    : Response.json({ url: 'https://checkout.example.test/session' }) })
  await settleCheckout(h)
  assert.equal(h.node('summary').props.formattedTotal, '$39.00')
  h.node('payment').props.onPlaceOrder()
  await h.runtime.flush()
  assert.equal(h.runtime.navigations.length, 0)
  assert.match(uiText(h.runtime.tree), /checkout.quoteChanged/)
  assert.equal(h.node('summary').props.formattedTotal, '$41.00')
  assert.equal(h.node('mobile-payment').props.totalLabel, '$41.00')
  assert.equal(h.node('summary').props.shippingRateSnapshot.originalShippingAmountUsd, 25)
  assert.equal(h.node('summary').props.formattedShipping, '$10.00')
  assert.equal(h.node('address-form').props.shippingQuote.options[0].amountUsd, 10)
  assert.equal(h.node('address-form').props.shippingQuote.options[0].snapshot.originalShippingAmountUsd, 25)
  assert.equal(h.calls.filter(call => call.path === '/api/checkout/session').length, 1)

  h.node('payment').props.onPlaceOrder()
  await h.runtime.flush()
  assert.deepEqual(h.calls.filter(call => call.path === '/api/checkout/session').map(call => call.body.expectedTotalMinor), [3900, 4100])
  assert.deepEqual(h.calls.filter(call => call.path === '/api/checkout/session')
    .map(call => call.body.expectedQuote.shippingAmountUsd), [8, 10])
  assert.equal(h.runtime.navigations.length, 1)
  h.runtime.unmount()
})

test('switching currency ignores a late quote and disables payment until the new quote arrives', async () => {
  const usd = deferred(), hkd = deferred()
  const h = checkoutFixture({ onQuote: body => body.currency === 'USD' ? usd.promise : hkd.promise })
  await settleCheckout(h)
  h.context.displayCurrency = 'HKD'
  h.runtime.render()
  await settleCheckout(h)
  usd.resolve(Response.json({ quote: { currency: 'USD', totalMinor: 3900 } }))
  await h.runtime.flush()
  assert.equal(h.node('payment').props.canPay, false)
  assert.equal(h.node('mobile-payment').props.isPriceReady, false)

  hkd.resolve(Response.json({ quote: { currency: 'HKD', totalMinor: 30420,
    subtotalUsd: 39, productDiscountUsd: 5, shippingDiscountUsd: 3, multiBookDiscountUsd: 0, shippingAmountUsd: 8 } }))
  await h.runtime.flush()
  assert.equal(h.node('payment').props.canPay, true)
  assert.match(h.node('mobile-payment').props.totalLabel, /304\.20/)
  h.runtime.unmount()
})

test('changing a quantity clears the payable total until the save is acknowledged and a new quote arrives', async () => {
  const saved = deferred()
  const h = checkoutFixture({ onQuantity: () => saved.promise })
  await settleCheckout(h)
  const quoteCount = () => h.calls.filter(call => call.path === '/api/checkout/quote').length
  const initialQuotes = quoteCount()
  assert.equal(h.node('payment').props.canPay, true)
  h.node('items').props.onQuantityChange('line-1', 2)
  await h.runtime.flush()
  assert.equal(quoteCount(), initialQuotes)
  assert.equal(h.node('payment').props.canPay, false)
  h.node('payment').props.onPlaceOrder()
  assert.equal(h.calls.filter(call => call.path === '/api/checkout/session').length, 0)
  saved.resolve(true)
  await settleCheckout(h)
  assert.equal(quoteCount(), initialQuotes + 1)
  assert.equal(h.node('payment').props.canPay, true)
  h.runtime.unmount()
})

test('mobile review jumps to the summary without starting Stripe', async () => {
  const h = checkoutFixture(); await settleCheckout(h)
  const actions = []
  h.runtime.document.getElementById = id => ({
    scrollIntoView: options => actions.push([id, options.block]),
    focus: options => actions.push([id, options.preventScroll]),
  })
  h.node('mobile-payment').props.onClick()
  assert.deepEqual(actions, [['checkout-order-summary', 'start'], ['checkout-order-summary', true]])
  assert.equal(h.calls.filter(call => call.path === '/api/checkout/session').length, 0)
  h.runtime.unmount()
})

test('an opted-in address save runs only after a successful session and cannot prevent redirect', async () => {
  const session = deferred()
  const h = checkoutFixture({ onPayment: () => session.promise, onAddressSave: () => Promise.reject(Error('offline')) })
  await settleCheckout(h)
  h.node('address-form').props.onSaveAddressChange(true)
  await h.runtime.flush()
  assert.equal(h.node('address-form').props.saveAddress, true)
  h.node('payment').props.onPlaceOrder(); await h.runtime.flush()
  assert.equal(h.calls.filter(call => call.path === '/api/user/addresses').length, 0)
  session.resolve(Response.json({ url: 'https://checkout.example.test/session' }))
  await h.runtime.flush()
  const save = h.calls.find(call => call.path === '/api/user/addresses')
  assert.equal(save.keepalive, true)
  assert.deepEqual(save.body.address, h.calls.find(call => call.path === '/api/checkout/session').body.shippingAddress)
  assert.deepEqual(h.runtime.navigations, ['https://checkout.example.test/session'])
  h.runtime.unmount()
})

test('guest and member restore a direct PDF order with email only, even with a cached physical address', async () => {
  for (const signedIn of [true, false]) {
    const h = checkoutFixture({ originalPdf: true, signedIn, draft: address })
    h.order = { ...order(), shipping_address: {}, shipping_method: null, shipping_rate_snapshot: null, shipping_amount_usd: 0 }
    await settleCheckout(h)
    assert.equal(h.node('address-form'), undefined)
    assert.equal(h.node('summary').props.showShipping, false)
    assert.equal(h.node('items').props.originalPdf, true)
    assert.equal(h.node('payment').props.canPay, true)
    h.node('payment').props.onPlaceOrder()
    await h.runtime.flush()
    const submitted = h.calls.find(call => call.path === '/api/checkout/session')?.body
    assert.equal(submitted?.orderId, 'order-1')
    assert.equal(submitted.email, address.email)
    assert.equal(submitted.shippingAddress, undefined)
    assert.equal(h.calls.some(call => call.path === '/api/checkout/shipping-quote' || call.path === '/api/user/addresses'), false)
    h.runtime.unmount()
  }
})

test('an original hardcover restores the single-book controls and keeps its shipping step', async () => {
  const h = checkoutFixture({ originalEdition: true })
  await settleCheckout(h)
  assert.equal(h.node('items').props.originalEdition, true)
  assert.equal(h.node('items').props.originalPdf, false)
  assert.ok(h.node('address-form'))
  assert.equal(h.node('summary').props.showShipping, true)
  h.runtime.unmount()
})

test('restored personal PDF keeps cart controls and submits email only, mixed checkout restores shipping', async () => {
  const pdf = { ...item, personalization: { bookType: 'digital' } }
  for (const mixed of [false, true]) {
    const rows = mixed ? [pdf, { ...item, id: 'physical' }] : [pdf]
    const h = checkoutFixture({ rows })
    await settleCheckout(h)
    assert.equal(h.node('items').props.originalEdition, false)
    assert.equal(Boolean(h.node('address-form')), mixed)
    assert.equal(h.node('summary').props.showShipping, mixed)
    h.node('payment').props.onPlaceOrder()
    await h.runtime.flush()
    const submitted = h.calls.find(call => call.path === '/api/checkout/session')?.body
    assert.equal(submitted?.email, address.email)
    assert.equal(Boolean(submitted.shippingAddress), mixed)
    if (!mixed) assert.equal(h.calls.some(call => call.path === '/api/checkout/shipping-quote'), false)
    h.runtime.unmount()
  }
})

test('guest with valid email and shipping quote can apply a code before finishing recipient details', async () => {
  const h = checkoutFixture({signedIn: false})
  await settleCheckout(h)
  h.node('address-form').props.onFormChange({phone: ''})
  await settleCheckout(h)
  assert.equal(h.node('discount').props.canApply, true)
  assert.equal(h.node('summary').props.isPriceReady, false)
  assert.equal(await h.node('discount').props.onApplyDiscountCode('TEST-CARD'), true)
  assert.ok(h.calls.some(c => c.path === '/api/checkout/apply-promo-code' && c.body.code === 'TEST-CARD'))
  h.node('payment').props.onPlaceOrder()
  await h.runtime.flush()
  assert.equal(h.calls.some(c => c.path === '/api/checkout/session'), false)
  h.runtime.unmount()
})

test('typed code enables manual Apply before checkout is ready and waits for the click', async () => {
  const h = discountFixture({ allowAutoApply: true, canApply: false, orderId: null })
  await h.runtime.flush()
  const input = () => uiNodes(h.runtime.tree).find(n => n.type === 'input' && n.props.type === 'text')
  const apply = () => uiNodes(h.runtime.tree).find(n => n.type === 'button' && uiText(n) === 'checkout.applyCode')
  input().props.onChange({ target: { value: '   ' } }); await h.runtime.flush()
  assert.equal(apply().props.disabled, true)
  input().props.onChange({ target: { value: 'a' } }); await h.runtime.flush()
  assert.equal(apply().props.disabled, false)
  h.runtime.update({ ...h.props, orderId: 'order-1', canApply: true }); await h.runtime.flush()
  assert.deepEqual(h.calls, [])
  apply().props.onClick(); await h.runtime.flush()
  assert.deepEqual(h.calls, ['A'])
  h.runtime.unmount()
})

test('click with missing contact details explains what is needed and does not reserve an offer', async () => {
  const h = checkoutFixture({ signedIn: false })
  await settleCheckout(h)
  h.node('contact-form').props.onFormChange({ email: 'incomplete' }); await settleCheckout(h)
  assert.equal(await h.node('discount').props.onApplyDiscountCode('TEST-CARD'), false)
  await h.runtime.flush()
  assert.equal(h.node('discount').props.discountError, 'checkout.emailInvalidError')
  assert.ok(!h.calls.some(c => c.path === '/api/checkout/apply-promo-code'))
  assert.equal(typeof h.node('discount').props.onVoucherSignIn, 'function')
  h.runtime.unmount()
})

test('guest can remove an invalid zero-saving code without removing the second slot', async () => {
  const cleared=[]
  const h=discountFixture({offerUnavailable:true,appliedProductCode:'BOOK5',appliedShippingCode:'SHIP3',
    appliedProductDiscountInstrumentId:'product',appliedShippingDiscountInstrumentId:'shipping',
    onClearAppliedDiscount:async group=>{cleared.push(group);return true}})
  await h.runtime.flush()
  const buttons=uiNodes(h.runtime.tree).filter(n=>n.type==='button'&&n.props['aria-label']?.includes('checkout.removeCode'))
  assert.equal(buttons.length,2)
  assert.equal(buttons[0].props.disabled,false)
  buttons[0].props.onClick()
  assert.deepEqual(cleared,['product_discount'])
  assert.deepEqual(h.calls,[])
  h.runtime.unmount()
})

test('voucher eligibility changes exactly at expiry without an unrelated re-render',async()=>{
  const voucher={instrumentId:'gift',name:'Gift',effectType:'fixed_amount',effectConfig:{amount_usd:8},
    expiresAt:new Date(5000).toISOString()}
  const h=discountFixture({isOpen:false,isSignedIn:true,currency:'USD',quotedSubtotalUsd:5,rewardVouchers:[voucher]})
  await h.runtime.flush()
  h.runtime.advance(4999)
  assert.match(uiText(h.runtime.tree),/checkout.discountWithVouchers/)
  h.runtime.advance(1)
  await h.runtime.flush()
  assert.doesNotMatch(uiText(h.runtime.tree),/checkout.discountWithVouchers|checkout.voucherValueHint|checkout.voucherAvailable/)
  assert.match(uiText(h.runtime.tree),/checkout.discountCodePlaceholder/)
  h.runtime.unmount()
})

test('adding a still-saving cart row to an open checkout awaits confirmation before any mutation',async()=>{
 for (const success of [false,true]) {
  const h=checkoutFixture()
  await settleCheckout(h)
  const extra={...item,id:'extra'}
  const waiting=deferred()
  let added=0
  h.context.cart=[extra]
  h.context.cartFormats={blocked:id=>id==='extra',flush:()=>waiting.promise}
  h.context.addToCheckout=()=>{added++}
  h.runtime.render();await h.runtime.flush()
  const started=()=>h.calls.filter(r=>r.path==='/api/orders/start').length
  const result=h.node('items').props.onAddFromCartItems([extra])
  assert.equal(added,0);assert.equal(started(),0)
  waiting.resolve(success)
  assert.equal(await result,success)
  assert.equal(added,Number(success));assert.equal(started(),Number(success))
  h.runtime.unmount()
 }
})
test('history into checkout never starts an order while a selected format is pending or unresolved',async()=>{
 for (const problem of [true,false]) {
  const h=checkoutFixture({search:'?ids=line-1',withItem:false})
  const row={...item,id:'line-1'}
  h.context.cart=[row];h.context.checkoutItems=[row]
  h.context.cartFormats={blocked:()=>true,issue:()=>problem?{message:'Review the new price.'}:undefined}
  h.runtime.render();await settleCheckout(h)
  assert.equal(h.calls.some(r=>r.path==='/api/orders/start'),false)
  if (problem) assert.match(uiText(h.runtime.tree),/Review the new price/)
  else assert.ok(uiNodes(h.runtime.tree).some(n=>n.props?.['data-checkout-loading-shell']))
  h.runtime.unmount()
 }
})

test('leaving or switching orders during a format save cancels the old checkout addition',async()=>{
 for(const exit of ['unmount','switch']){
  const h=checkoutFixture()
  await settleCheckout(h)
  const extra={...item,id:'extra'}
  const waiting=deferred(),mutations=[]
  h.context.cart=[extra]
  h.context.cartFormats={blocked:id=>id==='extra',flush:()=>waiting.promise}
  h.context.addToCheckout=rows=>mutations.push(rows)
  h.context.removeFromCheckout=id=>mutations.push(id)
  h.runtime.render();await h.runtime.flush()
  const result=h.node('items').props.onAddFromCartItems([extra])
  if(exit==='unmount')h.runtime.unmount()
  else {
   h.runtime.window.location.search='?orderId=order-2'
   h.runtime.render()
  }
  h.context.checkoutItems=[{...item,id:'only-b'}]
  waiting.resolve(true)
  assert.equal(await result,false)
  assert.deepEqual(mutations,[])
  assert.equal(h.calls.some(r=>r.path==='/api/orders/start'),false)
  assert.deepEqual(h.context.checkoutItems.map(x=>x.id),['only-b'])
  if(exit!=='unmount')h.runtime.unmount()
 }
})

test('removing checkout lines updates the URL and the last one returns to Cart without restarting from stale ids',async()=>{
  for(const search of ['?ids=line-1,line-2&source=cart#resume','?orderId=order-1&source=cart']) {
    const rows=[item,{...item,id:'line-2'}]
    const h=checkoutFixture({search,rows})
    const prepared=[]
    h.context.cart=rows
    h.context.prepareCheckout=selected=>{prepared.push(selected);h.context.checkoutItems=selected}
    h.context.removeFromCheckout=(id,returned)=>{
      assert.equal(returned.id,id)
      h.context.checkoutItems=h.context.checkoutItems.filter(r=>r.id!==id)
    }
    await h.runtime.flush()
    const starts=()=>h.calls.filter(c=>c.path==='/api/orders/start').length
    const initial=starts()
    assert.equal(await removeLine(h, 'line-1'),true)
    await h.runtime.flush()
    assert.deepEqual(h.context.checkoutItems.map(r=>r.id),['line-2'])
    if(search.includes('ids='))assert.equal(h.runtime.window.location.search,'?ids=line-2&source=cart')
    assert.equal(h.runtime.replacement,undefined)
    assert.equal(await removeLine(h, 'line-2'),true)
    await h.runtime.flush()
    assert.equal(h.runtime.replacement,'/cart')
    assert.equal(h.context.checkoutItems.length,0)
    assert.equal(h.context.cart.length,2)
    assert.equal(prepared.length,0)
    assert.equal(starts(),initial)
    assert.equal(h.calls.filter(c=>c.path.startsWith('/api/cart?ids=')).length,0)
    h.runtime.unmount()
  }
})

test('failed, duplicate and late removals preserve selection and do not redirect another visit',async()=>{
  for(const late of [false,true]){
    const pending=deferred()
    const h=checkoutFixture({search:'?ids=line-1',onCancel:()=>pending.promise})
    await h.runtime.flush()
    const changes=[]
    h.context.removeFromCheckout=id=>changes.push(id)
    const remove=h.node('items').props.onRemoveItem
    const request=remove('line-1')
    h.runtime.advance(120)
    assert.equal(h.node('items'),undefined)
    assert.equal(await remove('line-1'),false)
    assert.equal(h.calls.filter(c=>c.path==='/api/orders/cancel').length,1)
    if(late){
      h.runtime.window.location.search='?ids=line-2'
      await h.runtime.flush()
    }
    pending.resolve(late?Response.json({ok:true}):Response.json({error:'changed'},{status:409}))
    assert.equal(await request,false)
    assert.equal(changes.length,0)
    assert.equal(h.runtime.replacement,undefined)
    h.runtime.unmount()
  }
})

test('Checkout MiniCart removes selected rows, updates ids and leaves the last line without replaying selection',async()=>{
  for(const search of ['?ids=line-1,line-2&source=cart','?orderId=order-1']) {
    const rows=[item,{...item,id:'line-2'}]
    const h=checkoutFixture({search,rows,signedIn:false})
    h.context.cart=rows
    h.context.removeFromCheckout=(id,removed,action)=>{
      assert.equal(action,'remove')
      assert.equal(removed.id,id)
      h.context.cart=h.context.cart.filter(r=>r.id!==id)
      h.context.checkoutItems=h.context.checkoutItems.filter(r=>r.id!==id)
    }
    await h.runtime.flush()
    assert.equal(h.context.miniRemove('unrelated'),undefined)
    assert.equal(await h.context.miniRemove('line-1'),true)
    await h.runtime.flush()
    if(search.includes('ids='))assert.equal(h.runtime.window.location.search,'?ids=line-2&source=cart')
    assert.equal(h.runtime.replacement,undefined)
    assert.equal(await h.context.miniRemove('line-2'),true)
    await h.runtime.flush()
    assert.equal(h.context.cart.length,0)
    assert.equal(h.runtime.replacement,'/cart')
    assert.equal(h.calls.filter(c=>c.path==='/api/cart'&&c.method==='DELETE').length,2)
    assert.equal(h.calls.filter(c=>c.path.startsWith('/api/cart?ids=')).length,0)
    h.runtime.unmount()
    assert.equal(h.context.miniRemove,null)
  }
})

const returnRows = n => Array.from({length:n}, (_,i)=>({...item,id:'line-'+(i+1),personalization:{bookType:'basic'}}))
const confirmedPrice = (overrides = {}) => Response.json({ quote: {
  currency:'USD',totalMinor:4700,subtotalUsd:39,productDiscountUsd:0,shippingDiscountUsd:0,
  multiBookDiscountUsd:0,shippingAmountUsd:8,originalShippingAmountUsd:20,...overrides,
} })
async function slowReturns({n=2, ...options}={}) {
  const pending = deferred()
  const rows = returnRows(n)
  const h = checkoutFixture({rows,onCancel:()=>pending.promise,onQuote:()=>confirmedPrice(),...options})
  h.context.cart = rows
  h.context.removeFromCheckout = (id,row,action) => {
    assert.equal(action,'return')
    assert.equal(row.id,id)
    h.context.checkoutItems=h.context.checkoutItems.filter(r=>r.id!==id)
  }
  h.pay = () => h.node('payment').props.onPlaceOrder()
  h.lines = () => h.node('items').props.items.map(r=>r.id)
  h.requests = name => h.calls.filter(c=>c.path==='/api/'+name)
  h.save = async (response=Response.json({ok:true})) => {
    pending.resolve(response)
    await settleCheckout(h)
  }
  await settleCheckout(h)
  return h
}

test('returns project instantly, coalesce, and one click waits for both commit and fresh quote',async()=>{
  const quote=deferred()
  const h=await slowReturns({n:3,onQuote:body=>body.expectedBooks.length===1?quote.promise:confirmedPrice()})
  const before=h.requests('checkout/quote').length
  const remove=h.node('items').props.onRemoveItem
  const a=remove('line-1'),b=remove('line-2')
  await h.runtime.flush()
  assert.deepEqual(h.lines(),['line-3'])
  assert.equal(h.context.checkoutItems.length,3)
  assert.equal(h.node('items').props.remainingCartItems.length,0)
  assert.equal(await h.context.miniRemove('line-1'),false)
  assert.equal(h.node('summary').props.estimated,true)
  assert.equal(h.node('summary').props.discountTotalUsd,0)
  assert.equal(h.node('summary').props.shippingDiscountTotalUsd,0)
  assert.equal(h.node('mobile-payment').props.estimated,true)
  assert.equal(h.node('payment').props.canPay,true)
  assert.equal(h.requests('orders/cancel').length,0)
  h.pay();h.pay()
  await settleCheckout(h)
  assert.equal(h.node('payment').props.preparingPayment,true)
  assert.deepEqual(h.requests('orders/cancel').map(c=>c.body.cartItemIds),[['line-1','line-2']])
  assert.equal(h.requests('checkout/quote').length,before)
  assert.equal(h.requests('checkout/session').length,0)
  await h.save()
  assert.equal(await a,true);assert.equal(await b,true)
  assert.equal(h.requests('checkout/session').length,0)
  assert.equal(h.requests('checkout/quote').length,before+1)
  quote.resolve(confirmedPrice())
  await settleCheckout(h)
  const sessions=h.requests('checkout/session')
  assert.equal(sessions.length,1)
  assert.equal(sessions[0].body.expectedTotalMinor,4700)
  assert.deepEqual(sessions[0].body.expectedBooks,[{id:'line-3',quantity:1,format:'basic'}])
  h.runtime.unmount()
})

test('a second batch failure restores only unsaved rows and cancels payment',async()=>{
  const first=deferred(), second=deferred()
  let calls=0
  const h=await slowReturns({n:4,onCancel:()=>++calls===1?first.promise:second.promise})
  const a=removeLine(h,'line-2')
  await h.runtime.flush()
  const b=h.node('items').props.onRemoveItem('line-1')
  const c=h.node('items').props.onRemoveItem('line-4')
  await h.runtime.flush()
  assert.deepEqual(h.lines(),['line-3'])
  h.pay()
  await h.runtime.flush()
  assert.equal(calls,1)
  first.resolve(Response.json({ok:true}))
  await h.runtime.flush()
  assert.deepEqual(h.requests('orders/cancel').map(c=>c.body.cartItemIds),[['line-2'],['line-1','line-4']])
  second.resolve(Response.json({error:'Please retry'},{status:409}))
  await settleCheckout(h)
  assert.deepEqual(await Promise.all([a,b,c]),[true,false,false])
  assert.deepEqual(h.lines(),['line-1','line-3','line-4'])
  assert.equal(h.node('payment').props.formError,'Please retry')
  assert.equal(h.requests('checkout/session').length,0)
  h.runtime.unmount()
})

test('a changed breakdown even at the same total, an unavailable quote or a return error never starts payment',async()=>{
  for(const scenario of ['price','breakdown','unavailable','failed']){
    const h=await slowReturns({onQuote:body=>{
      if(body.expectedBooks.length!==1)return confirmedPrice()
      if(scenario==='unavailable')return Response.json({},{status:409})
      return confirmedPrice(scenario==='price'?{totalMinor:4900,shippingAmountUsd:10}:{shippingAmountUsd:10,shippingDiscountUsd:2})
    }})
    const saved=h.node('items').props.onRemoveItem('line-1')
    await h.runtime.flush()
    h.pay()
    await h.runtime.flush()
    await h.save(scenario==='failed'?Response.json({error:'failed'},{status:500}):undefined)
    assert.equal(await saved,scenario!=='failed')
    assert.equal(h.requests('checkout/session').length,0,scenario)
    assert.equal(h.node('payment').props.preparingPayment,false)
    if(scenario==='failed') assert.deepEqual(h.lines(),['line-1','line-2'])
    else if(scenario==='unavailable') assert.equal(h.node('payment').props.canPay,false)
    else {
      assert.match(uiText(h.runtime.tree),/checkout.quoteChanged/)
      h.pay()
      await h.runtime.flush()
      assert.equal(h.requests('checkout/session').length,1)
    }
    h.runtime.unmount()
  }
})

test('editing checkout, another removal or Stay here revokes a queued click',async()=>{
  for(const scenario of ['address','currency','quantity','remove','stay','merge','pagehide']){
    const h=await slowReturns({n:scenario==='remove'?3:2})
    const first=h.node('items').props.onRemoveItem('line-1')
    await h.runtime.flush()
    h.pay()
    await h.runtime.flush()
    assert.equal(h.node('payment').props.preparingPayment,true)
    if(scenario==='address')h.node('address-form').props.onFormChange({firstName:'Edited'})
    if(scenario==='currency')h.node('currency').props.onChange('HKD')
    if(scenario==='quantity')h.node('items').props.onQuantityChange('line-2',2)
    if(scenario==='remove')void h.node('items').props.onRemoveItem('line-2')
    if(scenario==='stay')uiNodes(h.runtime.tree).find(n=>n.type==='button'&&uiText(n)==='checkout.stayHere').props.onClick()
    if(scenario==='pagehide')h.runtime.window.dispatch('pagehide')
    if(scenario==='merge')h.context.customerMergeFailed=true
    await h.runtime.flush()
    assert.equal(h.node('payment').props.preparingPayment,false,scenario)
    await h.save()
    assert.equal(await first,scenario!=='pagehide',scenario)
    if(scenario==='pagehide')assert.equal(h.context.checkoutItems.length,2)
    assert.equal(h.requests('checkout/session').length,0,scenario)
    h.runtime.unmount()
  }
})

test('a guest click survives its own ids cleanup but not an unrelated selection while awaiting the quote',async()=>{
  for(const navigate of [false,true]){
    const quote=deferred()
    const h=await slowReturns({search:'?ids=line-1,line-2&source=cart',signedIn:false,draft:address,
      onQuote:body=>body.expectedBooks.length===1?quote.promise:confirmedPrice()})
    const saved=h.node('items').props.onRemoveItem('line-1')
    await h.runtime.flush()
    h.pay()
    await h.runtime.flush()
    await h.save()
    assert.equal(await saved,true)
    assert.equal(h.runtime.window.location.search,'?ids=line-2&source=cart')
    assert.equal(h.node('payment').props.preparingPayment,true)
    if(navigate) {
      h.runtime.window.location.search='?ids=line-3'
      await h.runtime.flush()
    }
    quote.resolve(confirmedPrice())
    await settleCheckout(h)
    const requests=h.requests('checkout/session')
    assert.equal(requests.length,navigate?0:1)
    if(!navigate)assert.equal(requests[0].body.isGuest,true)
    h.runtime.unmount()
  }
})

test('leaving before the batch starts cancels it, and a late response cannot redirect the next visit',async()=>{
  for(const inFlight of [false,true]){
    const pending=deferred()
    const h=await slowReturns({onCancel:()=>pending.promise})
    const request=h.node('items').props.onRemoveItem('line-1')
    await h.runtime.flush()
    if(inFlight) h.pay()
    h.runtime.unmount()
    pending.resolve(Response.json({ok:true}))
    h.runtime.advance(1000)
    assert.equal(await request,false)
    assert.equal(h.requests('orders/cancel').length,inFlight?1:0)
    assert.equal(h.requests('checkout/session').length,0)
    assert.equal(h.context.checkoutItems.length,2)
    assert.equal(h.runtime.replacement,undefined)
  }
})

test('a late session cannot write history, persist an address or redirect a different visit',async()=>{
  for(const scenario of ['selection','pagehide','unmount','order']){
    const session=deferred()
    const h=await slowReturns({search:'?ids=line-1,line-2',draft:address,onPayment:()=>session.promise})
    h.node('address-form').props.onSaveAddressChange(true)
    await h.runtime.flush()
    const request=h.node('items').props.onRemoveItem('line-1')
    await h.runtime.flush()
    h.pay()
    await h.runtime.flush()
    await h.save()
    assert.equal(await request,true)
    assert.equal(h.requests('checkout/session').length,1)
    const browser=h.runtime.window
    if(scenario==='pagehide')browser.dispatch('pagehide')
    if(scenario==='unmount') {
      h.runtime.unmount()
      browser.history.replaceState(null,'','/cart')
    }
    if(scenario==='selection') browser.history.replaceState(null,'','/checkout?ids=line-3')
    if(scenario==='order') browser.history.replaceState(null,'','/checkout?orderId=order-2')
    if(scenario!=='unmount')await h.runtime.flush()
    const before=browser.location.href
    session.resolve(Response.json({url:'https://checkout.example.test/old'}))
    if(scenario!=='unmount')await settleCheckout(h)
    else await new Promise(resolve=>setImmediate(resolve))
    assert.equal(browser.location.href,before,scenario)
    assert.equal(h.requests('user/addresses').length,0,scenario)
    assert.deepEqual(h.runtime.navigations,[],scenario)
    if(scenario!=='unmount')h.runtime.unmount()
  }
})

test('each confirmed batch updates ids and selected rows before continuing, including on Back',async()=>{
  for(const leave of [true,false]){
    const first=deferred(),second=deferred(),session=deferred()
    let count=0
    const h=await slowReturns({n:3,search:'?ids=line-1,line-2,line-3&source=cart',draft:address,
      onCancel:()=>++count===1?first.promise:second.promise,onPayment:()=>session.promise})
    const a=removeLine(h,'line-1')
    await h.runtime.flush()
    const b=h.node('items').props.onRemoveItem('line-2')
    await h.runtime.flush()
    h.pay()
    await h.runtime.flush()
    first.resolve(Response.json({ok:true}))
    await h.runtime.flush()
    assert.equal(count,2)
    assert.deepEqual(h.context.checkoutItems.map(item=>item.id),['line-2','line-3'])
    assert.equal(decodeURIComponent(h.runtime.window.location.search),'?ids=line-2,line-3&source=cart')
    assert.equal(await a,true)
    if(leave){
      h.runtime.unmount()
      assert.equal(await b,false)
      const back=checkoutFixture({rows:h.context.checkoutItems,search:h.runtime.window.location.search,draft:address})
      await settleCheckout(back)
      assert.deepEqual(back.calls.find(c=>c.path==='/api/orders/start').body.items.map(x=>x.cartItemId),['line-2','line-3'])
      back.runtime.unmount()
      second.resolve(Response.json({ok:true}))
      assert.equal(h.requests('checkout/session').length,0)
    }else{
      assert.equal(h.node('payment').props.preparingPayment,true)
      second.resolve(Response.json({ok:true}))
      await settleCheckout(h)
      assert.equal(await b,true)
      assert.equal(h.requests('checkout/session').length,1)
      assert.deepEqual(h.context.checkoutItems.map(item=>item.id),['line-3'])
      assert.deepEqual(h.requests('checkout/session')[0].body.items,[{id:'line-3',quantity:1}])
      assert.equal(h.runtime.window.location.search,'?ids=line-3&source=cart')
      session.resolve(Response.json({url:'https://checkout.example.test/confirmed'}))
      await h.runtime.flush()
      assert.deepEqual(h.runtime.navigations,['https://checkout.example.test/confirmed'])
      assert.equal(h.runtime.window.location.search,'?ids=line-3&source=cart&orderId=order-1&step=payment')
      h.runtime.unmount()
    }
  }
})

test('Back to address discards a pending session and releases only its own payment lock',async()=>{
  for(const kind of ['ok','conflict','network']){
    const gate=deferred(),next=deferred()
    let attempt=0
    const h=await slowReturns({onPayment:async()=>{
      if(++attempt>1)return next.promise
      await gate.promise
      if(kind==='network')throw Error('Offline')
      if(kind==='conflict')return Response.json({error:'old conflict'},{status:409})
      return Response.json({url:'https://checkout.example.test/old'})
    }})
    const saved=h.node('items').props.onRemoveItem('line-1')
    await h.runtime.flush()
    h.pay()
    await h.runtime.flush()
    await h.save()
    assert.equal(await saved,true)
    assert.equal(attempt,1)
    uiNodes(h.runtime.tree).find(n=>n.type==='button'&&uiText(n)==='checkout.backToAddress').props.onClick()
    await h.runtime.flush()
    gate.resolve()
    await settleCheckout(h)
    assert.equal(h.node('payment').props.isPlacingOrder,false,kind)
    assert.equal(h.node('payment').props.formError,'')
    assert.deepEqual(h.runtime.navigations,[])
    assert.equal(new URLSearchParams(h.runtime.window.location.search).has('step'),false)
    h.node('address-form').props.onFormChange({firstName:'Updated'})
    await settleCheckout(h)
    h.pay()
    await h.runtime.flush()
    assert.equal(attempt,2)
    next.resolve(Response.json({url:'https://checkout.example.test/new'}))
    await h.runtime.flush()
    assert.deepEqual(h.runtime.navigations,['https://checkout.example.test/new'])
    h.runtime.unmount()
  }
})

test('a stale session response cannot unlock an in-flight payment on the next visit',async()=>{
  const first=deferred(),second=deferred()
  let n=0
  const h=await slowReturns({onPayment:()=>++n===1?first.promise:second.promise})
  h.pay()
  await h.runtime.flush()
  h.runtime.window.dispatch('pagehide')
  h.runtime.window.dispatch('pageshow',{persisted:true})
  await settleCheckout(h)
  h.pay()
  await h.runtime.flush()
  assert.equal(n,2)
  first.resolve(Response.json({url:'https://checkout.example.test/old'}))
  await h.runtime.flush()
  assert.equal(h.node('payment').props.isPlacingOrder,true)
  assert.deepEqual(h.runtime.navigations,[])
  second.resolve(Response.json({url:'https://checkout.example.test/new'}))
  await h.runtime.flush()
  assert.deepEqual(h.runtime.navigations,['https://checkout.example.test/new'])
  h.runtime.unmount()
})

test('cold checkout accepts Remove before start, batches through the wait and preserves a single payment click',async()=>{
  const start=deferred()
  const h=await slowReturns({n:3,search:'?ids=line-1,line-2,line-3',draft:address,onStart:()=>start.promise})
  assert.equal(h.requests('orders/start').length,1)
  const first=h.node('items').props.onRemoveItem('line-1')
  await h.runtime.flush()
  assert.deepEqual(h.lines(),['line-2','line-3'])
  h.runtime.advance(500)
  const second=h.node('items').props.onRemoveItem('line-2')
  await h.runtime.flush()
  assert.deepEqual(h.lines(),['line-3'])
  assert.equal(h.node('payment').props.canPay,true)
  h.pay()
  await settleCheckout(h)
  assert.equal(h.node('payment').props.preparingPayment,true)
  assert.equal(h.requests('orders/cancel').length,0)
  assert.equal(h.requests('checkout/quote').length,0)
  assert.equal(h.requests('checkout/session').length,0)
  assert.equal(h.requests('orders/start').length,1)
  start.resolve(Response.json({orderId:'order-cold',items:[],cartItemIds:['line-1','line-2','line-3']}))
  await settleCheckout(h)
  assert.deepEqual(h.requests('orders/cancel').map(c=>[c.body.orderId,c.body.cartItemIds]),[['order-cold',['line-1','line-2']]])
  assert.equal(h.requests('checkout/session').length,0)
  await h.save()
  assert.deepEqual(await Promise.all([first,second]),[true,true])
  assert.equal(h.requests('orders/start').length,1)
  assert.deepEqual(h.requests('checkout/session').map(c=>[c.body.orderId,c.body.items]),[['order-cold',[{id:'line-3',quantity:1}]]])
  h.runtime.unmount()
})

test('cold checkout restores rows on start failure and allows an explicit guest retry',async()=>{
  for(const failure of ['missing-id','network','conflict']){
    const start=deferred()
    let calls=0
    const h=await slowReturns({search:'?ids=line-1,line-2',draft:address,signedIn:false,onStart:async()=>{
      if(++calls>1)return Response.json({orderId:'retry-order',items:[]})
      await start.promise
      if(failure==='network')throw Error('offline')
      if(failure==='conflict')return Response.json({error:'changed'},{status:409})
      return Response.json({items:[]})
    }})
    const saved=h.node('items').props.onRemoveItem('line-1')
    await h.runtime.flush()
    h.pay()
    await h.runtime.flush()
    start.resolve()
    await settleCheckout(h)
    assert.equal(await saved,false)
    assert.equal(calls,1)
    assert.equal(h.requests('orders/cancel').length,0)
    assert.equal(h.requests('checkout/session').length,0)
    assert.deepEqual(h.lines(),['line-1','line-2'])
    assert.equal(h.node('payment').props.preparingPayment,false)
    assert.ok(h.node('payment').props.formError)
    assert.equal(h.runtime.window.location.search,'?ids=line-1,line-2')
    const retry=removeLine(h,'line-1')
    await h.save()
    assert.equal(await retry,true)
    assert.equal(calls,2)
    assert.deepEqual(h.requests('orders/cancel').map(c=>[c.body.customerId,c.body.orderId]),[[null,'retry-order']])
    assert.equal(h.requests('checkout/session').length,0)
    h.runtime.unmount()
  }
})

test('cold checkout removing every book waits for binding before returning to Cart',async()=>{
  const start=deferred()
  const h=await slowReturns({search:'?ids=line-1,line-2',onStart:()=>start.promise})
  const first=removeLine(h,'line-1')
  await h.runtime.flush()
  const last=removeLine(h,'line-2')
  await settleCheckout(h)
  assert.match(uiText(h.runtime.tree),/checkout.movingBooks/)
  assert.equal(h.runtime.replacement,undefined)
  assert.deepEqual(h.requests('orders/start').map(c=>c.body.items.map(i=>i.cartItemId)),[['line-1','line-2']])
  assert.equal(h.requests('orders/cancel').length,0)
  start.resolve(Response.json({orderId:'original',items:[]}))
  await h.save()
  assert.deepEqual(await Promise.all([first,last]),[true,true])
  assert.deepEqual(h.requests('orders/cancel').map(c=>[c.body.orderId,c.body.cartItemIds]),[['original',['line-1','line-2']]])
  assert.equal(h.requests('orders/start').length,1)
  assert.equal(h.requests('checkout/session').length,0)
  assert.equal(h.runtime.replacement,'/cart')
  h.runtime.unmount()
})

test('cold checkout drops stale returns and does not rebind old rows on selection change or exit',async()=>{
  for(const scenario of ['unmount','pagehide','selection']){
    const start=deferred()
    const h=await slowReturns({search:'?ids=line-1,line-2',draft:address,onStart:()=>start.promise})
    const saved=removeLine(h,'line-1')
    await h.runtime.flush()
    h.pay()
    await h.runtime.flush()
    if(scenario==='unmount')h.runtime.unmount()
    if(scenario==='pagehide')h.runtime.window.dispatch('pagehide')
    if(scenario==='selection'){
      h.runtime.window.location.search='?ids=line-3'
      await h.runtime.flush()
    }
    start.resolve(Response.json({orderId:'old-order',items:[]}))
    if(scenario!=='unmount')await settleCheckout(h)
    else await new Promise(resolve=>setImmediate(resolve))
    assert.equal(await saved,false,scenario)
    assert.equal(h.requests('orders/cancel').length,0,scenario)
    assert.equal(h.requests('orders/start').length,1,scenario)
    assert.equal(h.requests('checkout/session').length,0,scenario)
    assert.equal(h.runtime.replacement,undefined)
    assert.deepEqual(h.context.checkoutItems.map(r=>r.id),['line-1','line-2'])
    if(scenario!=='unmount')h.runtime.unmount()
  }
})

test('cold checkout additions wait for the same order and saved format in either order, with correct history',async()=>{
  for(const orderFirst of [true,false]){
    const start=deferred(),format=deferred()
    const h=await slowReturns({search:'?ids=line-1,line-2&source=cart#summary',draft:address,
      onStart:body=>body.orderId?Response.json({orderId:body.orderId,items:[]}):start.promise})
    const extra=returnRows(3)[2]
    h.context.cart=[...h.context.cart,extra]
    h.context.cartFormats.flush=()=>format.promise
    h.context.addToCheckout=rows=>{h.context.checkoutItems=[...h.context.checkoutItems,...rows]}
    await h.runtime.flush()
    const add=h.node('items').props.onAddFromCartItems([extra])
    const bound=()=>start.resolve(Response.json({orderId:'original',items:[]}))
    if(orderFirst)bound()
    else format.resolve(true)
    await h.runtime.flush()
    assert.equal(h.requests('orders/start').length,1)
    if(orderFirst)format.resolve(true)
    else bound()
    assert.equal(await add,true)
    await settleCheckout(h)
    assert.deepEqual(h.requests('orders/start').map(c=>[c.body.orderId,c.body.selectionSource,c.body.items.map(i=>i.cartItemId)]),
      [[null,'cart',['line-1','line-2']],['original',undefined,['line-3']]])
    assert.deepEqual(h.lines(),['line-1','line-2','line-3'])
    assert.equal(decodeURIComponent(h.runtime.window.location.search),'?ids=line-1,line-2,line-3&source=cart')
    assert.equal(h.runtime.window.location.hash,'#summary')
    const search=h.runtime.window.location.search
    h.runtime.unmount()
    for (const entry of [search,'?ids=line-1,line-2']){
      const back=await slowReturns({n:3,search:entry,draft:address})
      assert.deepEqual(back.requests('orders/start').map(c=>c.body.items.map(i=>i.cartItemId)),[['line-1','line-2','line-3']])
      assert.equal(back.node('payment').props.canPay,true)
      const remove=removeLine(back,'line-3')
      await back.save()
      assert.equal(await remove,true)
      assert.deepEqual(back.lines(),['line-1','line-2'])
      assert.equal(back.node('payment').props.canPay,true)
      back.pay()
      await back.runtime.flush()
      assert.deepEqual(back.requests('checkout/session')[0].body.items.map(i=>i.id),['line-1','line-2'])
      back.runtime.unmount()
    }
  }
})

test('cold checkout addition cannot create another order when the original start fails',async()=>{
  const start=deferred()
  const h=await slowReturns({search:'?ids=line-1,line-2',onStart:()=>start.promise})
  const extra=returnRows(3)[2]
  h.context.cartFormats.flush=async()=>true
  h.context.addToCheckout=()=>assert.fail('unbound addition')
  const add=h.node('items').props.onAddFromCartItems([extra])
  start.resolve(Response.json({},{status:409}))
  assert.equal(await add,false)
  await settleCheckout(h)
  assert.equal(h.requests('orders/start').length,1)
  assert.equal(h.runtime.window.location.search,'?ids=line-1,line-2')
  assert.deepEqual(h.lines(),['line-1','line-2'])
  h.runtime.unmount()
})

test('cold checkout from a stale history link uses only surviving rows for payment or return',async()=>{
  for(const pay of [true,false]){
    const h=await slowReturns({n:1,search:'?ids=line-1,line-2&source=cart',draft:address})
    assert.deepEqual(h.requests('orders/start').map(c=>c.body.items.map(i=>i.cartItemId)),[['line-1']])
    assert.equal(h.node('payment').props.canPay,true)
    if(pay){
      h.pay()
      await h.runtime.flush()
      assert.deepEqual(h.requests('checkout/session').map(c=>c.body.items.map(i=>i.id)),[['line-1']])
    }else{
      const saved=removeLine(h,'line-1')
      await h.save()
      assert.equal(await saved,true)
      assert.equal(h.runtime.replacement,'/cart')
    }
    h.runtime.unmount()
  }
})

test('cold checkout can return added books in batches ending at the original ids',async()=>{
  const first=deferred(),second=deferred()
  let count=0
  const h=await slowReturns({n:4,search:'?ids=line-1,line-2&source=cart#summary',draft:address,
    onCancel:()=>++count===1?first.promise:second.promise})
  const a=removeLine(h,'line-3')
  await h.runtime.flush()
  const b=removeLine(h,'line-4')
  first.resolve(Response.json({ok:true}))
  await h.runtime.flush()
  assert.equal(decodeURIComponent(h.runtime.window.location.search),'?ids=line-1,line-2,line-4&source=cart')
  second.resolve(Response.json({ok:true}))
  await settleCheckout(h)
  assert.deepEqual(await Promise.all([a,b]),[true,true])
  assert.equal(decodeURIComponent(h.runtime.window.location.search),'?ids=line-1,line-2&source=cart')
  assert.equal(h.runtime.window.location.hash,'#summary')
  assert.deepEqual(h.lines(),['line-1','line-2'])
  assert.equal(h.node('payment').props.canPay,true)
  h.runtime.unmount()
})

test('cold checkout waits for matching rows when the new URL arrives first',async()=>{
  for(const next of [['line-1','line-2','line-3'],['line-2'],['line-3','line-4'],['line-1','line-2']]){
    const original=deferred()
    let calls=0
    const h=await slowReturns({search:'?ids=line-1,line-2',draft:address,
      onStart:()=>++calls===1?original.promise:Response.json({orderId:'fresh',items:[]})})
    const removed=removeLine(h,'line-2')
    await h.runtime.flush()
    h.pay()
    await h.runtime.flush()
    if(next.join(',')==='line-1,line-2'){
      h.runtime.window.location.search='?ids=line-3'
      await h.runtime.flush()
      h.context.checkoutItems=returnRows(3)
    }
    h.runtime.window.location.search='?ids='+next.join(',')
    await h.runtime.flush()
    assert.equal(await removed,false)
    assert.equal(calls,1,'must not restart with stale lines for '+next.join(','))
    h.context.checkoutItems=returnRows(4).filter(row=>next.includes(row.id))
    await settleCheckout(h)
    original.resolve(Response.json({orderId:'old',items:[]}))
    await settleCheckout(h)
    assert.deepEqual(h.requests('orders/start').map(c=>c.body.items.map(i=>i.cartItemId)),[['line-1','line-2'],next])
    assert.deepEqual(h.requests('checkout/quote').map(c=>[c.body.orderId,c.body.expectedBooks.map(i=>i.id)]),[['fresh',next]])
    assert.equal(h.requests('orders/cancel').length,0)
    assert.equal(h.requests('checkout/session').length,0)
    h.runtime.unmount()
  }
})

test('Checkout edits a restored order without rehydrating stale formats or spending an invalid voucher', async () => {
  const rows=returnRows(1)
  const receipt=deferred()
  const h=await slowReturns({rows,onQuote:body=>body.expectedBooks[0].format==='digital'
    ? Response.json({code:'checkout_offer_unavailable'}, {status:409}) : confirmedPrice()})
  const {context,runtime}=h
  let pending=false
  const project=row=>({...row,priceAtPurchase:19,personalization:{...row.personalization,bookType:'digital'}})
  Object.assign(context.cartFormats,{
    blocked:()=>pending,
    choose(row,target,binding){
      assert.equal(binding.order,'order-1')
      assert.equal(target,'digital')
      pending=true
      return receipt.promise
    },
    display:project,
    flush:()=>receipt.promise,
  })
  const initialReads=h.requests('orders/order-1').length
  const quotes=h.requests('checkout/quote').length
  h.node('items').props.onFormat(rows[0],'digital')
  await runtime.flush()
  assert.equal(h.node('items').props.items[0].priceAtPurchase,19)
  assert.equal(h.node('summary').props.showShipping,false)
  assert.equal(h.node('discount').props.discountTotalUsd,0)
  assert.equal(h.node('discount').props.shippingDiscountTotalUsd,0)
  assert.equal(h.node('discount').props.canApply,false)
  assert.equal(h.node('payment').props.canPay,true)
  h.pay()
  await settleCheckout(h)
  assert.equal(h.requests('checkout/quote').length,quotes)
  assert.equal(h.requests('checkout/session').length,0)
  context.checkoutItems=rows.map(project)
  pending=false;receipt.resolve(true)
  await settleCheckout(h)
  assert.equal(h.requests('orders/order-1').length,initialReads)
  assert.equal(h.requests('checkout/quote').at(-1).body.expectedBooks[0].format,'digital')
  assert.equal(h.node('discount').props.offerUnavailable,true)
  assert.equal(h.node('discount').props.appliedShippingCode,'SHIP3')
  assert.equal(h.node('discount').props.appliedProductCode,'BOOK5')
  assert.equal(h.node('discount').props.canApply,true)
  assert.equal(h.node('payment').props.canPay,false)
  assert.equal(h.requests('checkout/session').length,0)
  runtime.unmount()
})
