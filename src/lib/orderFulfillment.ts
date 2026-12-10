import { getFrozenFinalProductionMode, initialFinalProductionStatus, resolveNewFinalProductionMode } from '@/lib/final-production'
import { parseFinalPageMetadataContract, FINAL_PAGE_SOURCE_COUNT } from '@/lib/final-page-metadata'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { sendOrderConfirmationEmail } from '@/lib/email'
import { mapBookTypeToDisplay } from '@/lib/bookType'
import { hasBookMaterialFields } from '@/lib/order-materials'
import { giftLanguage } from '@/lib/christmas-gift-languages'
import { readGiftOrderAmounts } from '@/lib/christmas-gift-pricing'
import { convertUsdToCurrency, normalizeCheckoutCurrency } from '@/lib/locale-pricing'
import { normalizeOrderStatus, type OrderStatus } from '@/lib/order-status'
import { shippingStreet } from '@/lib/shipping-address'
import {
  resolveChildNameFromCustomization,
  resolvePersonalizedBookTitle,
} from '@/lib/personalized-book-title'
import { isFinalJobReleased } from '@/lib/purchase-state'
import {
  forceEnglishTextOverrides,
  normalizeStoryLanguage,
} from '@/lib/story-language'
import { loadStoryConfigForFinal } from '@/lib/story-config-server'
import { assertSignableStorageBucket } from '@/lib/storage-signing-policy'

type CheckoutItemInput = {
  id: string
  bookID?: string
  quantity?: number
  priceAtPurchase?: number
}

type ResolveCustomerResult = {
  customer_id: string
  is_guest: boolean
}

export async function resolveOrCreateCustomerByEmail(
  email: string,
  isGuest: boolean
): Promise<ResolveCustomerResult> {
  const normalizedEmail = email.trim().toLowerCase()
  const { data: existingCustomer } = await supabaseAdmin
    .from('customers')
    .select('customer_id, is_guest')
    .eq('email', normalizedEmail)
    .maybeSingle()

  const resolvedGuestFlag = existingCustomer?.is_guest === false ? false : isGuest

  const { data: customer, error: customerError } = await supabaseAdmin
    .from('customers')
    .upsert(
      {
        email: normalizedEmail,
        is_guest: resolvedGuestFlag,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'email' }
    )
    .select('customer_id, is_guest')
    .single()

  if (customerError || !customer) {
    throw new Error(`Failed to resolve customer: ${customerError?.message || 'unknown error'}`)
  }

  return customer
}

type FinalizeOrderInput = {
  orderId: string
  customerId: string
  email: string
  shippingAddress?: Record<string, unknown>
  billingAddress?: Record<string, unknown> | null
  shippingAmountUsd?: number
  shippingRateSnapshot?: Record<string, unknown> | null
  shippingMethod?: string | null
  shippingZoneCode?: string | null
  provider: 'stripe'
  providerRef?: string | null
  amount?: number | null
  currency?: string
  cartItemIds?: string[]
  receiptItems?: CheckoutItemInput[]
  deferPostPaymentWork?: boolean
}

type FinalizeOrderResult = {
  hasBookMaterials: boolean
  orderId: string
  displayId: string | null
  paymentId: string | null
  cartItemIds: string[]
  status: OrderStatus
}

type CartItemForFinal = {
  final_preview_purchase_sources?: {
    creation_id: string
    template_id: string
    preview_job_id: string
    face_source_path: string
    cover_path: string | null
  } | null
  product_type: string | null
  package_type: string | null
  cart_item_id: string
  creation_id: string | null
  final_job_id: string | null
  current_final: { upgrade_id: string | null; correction_source: string | null } | null
  price_at_purchase: number | null
  quantity: number | null
  creations: {
    template_id: string | null
    customize_snapshot: CustomizeSnapshot | null
    templates?: {
      name?: string | null
    } | null
  } | null
}

type OrderCoverLookupRow = {
  creations: (NonNullable<CartItemForFinal['creations']> & { preview_job_id: string | null }) | null
}

type OrderItemCoverLookupRow = {
  quantity: number | null
  creations:
    | (NonNullable<CartItemForFinal['creations']> & {
        preview_job_id: string | null
      })
    | null
}

type CustomizeSnapshot = {
  source?: string
  edition?: string
  language?: unknown
  bookType?: unknown
  storagePath?: unknown
  textOverrides?: {
    language?: unknown
    book_type?: unknown
  } | null
  text_overrides?: {
    language?: unknown
    book_type?: unknown
  } | null
  params?: Record<string, unknown> | null
}

type TemplateRow = {
  template_id: string
  default_config_path: string | null
}

function isUniqueViolation(error: { code?: string | null } | null | undefined) {
  return error?.code === '23505'
}

async function loadExistingPaymentId(orderId: string, provider?: string, providerRef?: string | null) {
  if (provider && providerRef) {
    const { data: existingPaymentByRef } = await supabaseAdmin
      .from('payments')
      .select('payment_id')
      .eq('order_id', orderId)
      .eq('provider', provider)
      .eq('provider_ref', providerRef)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (existingPaymentByRef?.payment_id) {
      return existingPaymentByRef.payment_id as string
    }
  }

  const { data: existingPayment } = await supabaseAdmin
    .from('payments')
    .select('payment_id')
    .eq('order_id', orderId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  return existingPayment?.payment_id ? (existingPayment.payment_id as string) : null
}

async function loadFinalJobIdsByCartItem(cartItemIds: string[]) {
  const result = new Map<string, string>()
  if (cartItemIds.length === 0) return result

  const { data: jobs, error } = await supabaseAdmin
    .from('jobs')
    .select('job_id, cart_item_id')
    .eq('job_type', 'final')
    .is('upgrade_id', null)
    .is('input_snapshot->>correction_source', null)
    .in('cart_item_id', cartItemIds)

  if (error) throw new Error(`Failed to recover existing Final jobs: ${error.message}`)
  for (const job of jobs ?? []) {
    if (job.cart_item_id && job.job_id) {
      result.set(job.cart_item_id, job.job_id)
    }
  }

  return result
}

function isPersonalisedPdfLine(item: CartItemForFinal) {
  return item.product_type === 'ebook' && item.package_type === 'digital'
}

function purchasedPreviewSource(item: CartItemForFinal) {
  const source = item.final_preview_purchase_sources
  if (item.creations?.customize_snapshot?.source === 'christmas-gift') return null
  return source && source.creation_id === item.creation_id && source.template_id === item.creations?.template_id
    ? source : null
}

function purchasedBookType(item: CartItemForFinal) {
  const snapshot = item.creations?.customize_snapshot
  return mapBookTypeToDisplay(item.package_type ?? snapshot?.textOverrides?.book_type ??
    snapshot?.text_overrides?.book_type ?? snapshot?.bookType)
}

type FinalWorkerSource = {
  job_id: string
  creation_id: string
  template_id: string
  created_at: string
  selected_book_type: string | null
  input_snapshot: {
    interior_artwork?: 'final' | 'voice-final'
    source?: string
    purchased_preview?: { job_id?: string; bucket?: string; cover_path?: string } | null
    face_source_path?: string
  } | null
}

function matchesPurchase(item: CartItemForFinal, job: FinalWorkerSource) {
  if (job.creation_id !== item.creation_id || job.template_id !== item.creations?.template_id) return false
  const edition = purchasedBookType(item)
  if (job.selected_book_type !== edition) return false
  const interiors = edition === 'Signature Voice' ? 'voice-final' : 'final'
  if ((job.input_snapshot?.interior_artwork ?? 'final') !== interiors) return false
  const source = purchasedPreviewSource(item)
  const preview = job.input_snapshot?.purchased_preview
  return !!(source?.cover_path && source.preview_job_id && source.face_source_path && preview
    && preview.bucket === 'raw-private' && preview.job_id === source.preview_job_id
    && preview.cover_path === source.cover_path && job.input_snapshot?.face_source_path === source.face_source_path)
}

async function loadReusableFinalJobs(items: CartItemForFinal[]) {
  const result = new Map<string, string>()
  const creationIds = Array.from(new Set(items.flatMap(item => item.creation_id ? [item.creation_id] : [])))
  if (!creationIds.length) return result

  const [worker, review] = await Promise.all([
    supabaseAdmin.from('jobs')
      .select('job_id, creation_id, template_id, selected_book_type, created_at, input_snapshot')
      .eq('job_type', 'final').is('upgrade_id', null)
      .is('input_snapshot->>correction_source', null).in('creation_id', creationIds),
    supabaseAdmin.from('final_jobs')
      .select('job_id, pdf_only, review_status, released_at, created_at')
      .in('creation_id', creationIds),
  ])
  if (worker.error || review.error) {
    throw new Error(`Failed to check reusable Finals: ${(worker.error ?? review.error)?.message}`)
  }
  const reviewByJob = new Map((review.data ?? []).map(row => [row.job_id, row]))
  // Prefer released work, then an existing review, then an in-flight worker job.
  const candidates = ((worker.data ?? []) as FinalWorkerSource[]).flatMap(job => {
    const row = reviewByJob.get(job.job_id)
    if (job.selected_book_type === 'Cloud Explorer' || row?.pdf_only) return []
    const rank = isFinalJobReleased(row) ? 2 : row ? 1 : 0
    return [{ job, rank, timestamp: Date.parse(row?.created_at ?? job.created_at) || 0 }]
  }).sort((a, b) => b.rank - a.rank || b.timestamp - a.timestamp || a.job.job_id.localeCompare(b.job.job_id))

  for (const item of items) {
    const match = candidates.find(({ job }) => matchesPurchase(item, job))
    if (match) result.set(item.cart_item_id, match.job.job_id)
  }
  return result
}

async function computeOrderTotal(orderId: string, cartItemIds?: string[]): Promise<number> {
  let query = supabaseAdmin
    .from('cart_items')
    .select('cart_item_id, quantity, price_at_purchase')
    .eq('order_id', orderId)

  if (cartItemIds && cartItemIds.length > 0) {
    query = query.in('cart_item_id', cartItemIds)
  }

  const { data: rows, error } = await query
  if (error || !rows) {
    throw new Error(`Failed to compute order total: ${error?.message || 'unknown error'}`)
  }
  return rows.reduce((sum, row) => {
    const price = Number(row.price_at_purchase ?? 0)
    const qty = Number(row.quantity ?? 1)
    return sum + price * qty
  }, 0)
}

async function loadOrderItemsForFinal(orderId: string, cartItemIds?: string[]): Promise<CartItemForFinal[]> {
  let query = supabaseAdmin
    .from('cart_items')
    .select(
      `
        cart_item_id,
        creation_id,
        final_job_id,
        current_final:jobs!fk_final_job(upgrade_id,correction_source:input_snapshot->>correction_source),
        product_type,
        package_type,
        price_at_purchase,
        quantity,
        final_preview_purchase_sources (creation_id, template_id, preview_job_id, face_source_path, cover_path),
        creations:creations (
          template_id,
          customize_snapshot,
          templates:templates (
            name
          )
        )
      `
    )
    .eq('order_id', orderId)

  if (cartItemIds && cartItemIds.length > 0) {
    query = query.in('cart_item_id', cartItemIds)
  }

  const { data, error } = await query
  if (error || !data) {
    throw new Error(`Failed to load cart items: ${error?.message || 'unknown error'}`)
  }
  return data as unknown as CartItemForFinal[]
}

// Email is opened days/weeks after sending, so the cover needs a long-lived
// signed URL (short ones would 404 by the time the parent reads the email).
const EMAIL_COVER_URL_TTL_SECONDS = 60 * 60 * 24 * 365 // 1 year

/**
 * Derive the face-swapped cover and its title from the same order item, reusing the
 * order-detail cover logic: creation → preview_job → output page 0 → signed URL.
 * Returns undefined if no cover is available (email falls back to placeholder).
 * Shared by order-confirmation and logistics emails.
 */
export async function loadOrderCover(orderId: string): Promise<{
  coverImageUrl: string
  coverTitle: string
} | undefined> {
  const { data: items } = await supabaseAdmin
    .from('cart_items')
    .select('creations:creations ( preview_job_id, template_id, customize_snapshot, templates:templates ( name ) )')
    .eq('order_id', orderId)

  const creation = ((items ?? []) as unknown as OrderCoverLookupRow[])
    .find((row) => Boolean(row.creations?.preview_job_id))?.creations
  const previewJobId = creation?.preview_job_id
  if (!previewJobId) return undefined

  const { data: job } = await supabaseAdmin
    .from('jobs')
    .select('output_assets')
    .eq('job_id', previewJobId)
    .maybeSingle()

  const outputAssets = job?.output_assets as
    | { bucket?: string; pages?: { page_index: number; storage_path: string }[] }
    | null
  const bucket = assertSignableStorageBucket(outputAssets?.bucket || 'raw-private')
  const pages = Array.isArray(outputAssets?.pages) ? outputAssets?.pages ?? [] : []
  const coverPage = pages.find((page) => page.page_index === 0) ?? pages[0]
  if (!coverPage?.storage_path) return undefined

  const { data: signed } = await supabaseAdmin.storage
    .from(bucket)
    .createSignedUrl(coverPage.storage_path, EMAIL_COVER_URL_TTL_SECONDS)
  if (!signed?.signedUrl) return undefined
  return {
    coverImageUrl: signed.signedUrl,
    coverTitle: resolvePersonalizedBookTitle({
      templateId: creation.template_id,
      templateName: creation.templates?.name,
      customizeSnapshot: creation.customize_snapshot,
    }),
  }
}

export async function loadOrderCoverUrl(orderId: string): Promise<string | undefined> {
  return (await loadOrderCover(orderId))?.coverImageUrl
}

type OrderItemWithCover = {
  name: string
  quantity: number
  childName?: string
  coverImageUrl?: string
}

/**
 * Load every item of an order with its display name, quantity, and face-swapped
 * cover URL (long-lived signed). Used by the unpaid-reminder email's cover gallery.
 */
export async function loadOrderItemsWithCovers(orderId: string): Promise<OrderItemWithCover[]> {
  const { data: rows, error } = await supabaseAdmin
    .from('cart_items')
    .select(
      `
        quantity,
        creations:creations (
          template_id,
          customize_snapshot,
          preview_job_id,
          templates:templates ( name )
        )
      `
    )
    .eq('order_id', orderId)

  if (error) throw new Error('Unable to load reminder order items')
  const items = (rows ?? []) as unknown as OrderItemCoverLookupRow[]
  if (items.length === 0) return []

  // Batch-resolve cover URLs for all preview jobs in one pass.
  const jobIds = Array.from(
    new Set(items.map((r) => r.creations?.preview_job_id).filter((v): v is string => Boolean(v)))
  )
  const coverByJob = new Map<string, string>()
  if (jobIds.length > 0) {
    const { data: jobs } = await supabaseAdmin
      .from('jobs')
      .select('job_id, output_assets')
      .in('job_id', jobIds)
    for (const job of jobs ?? []) {
      const assets = job.output_assets as
        | { bucket?: string; pages?: { page_index: number; storage_path: string }[] }
        | null
      const bucket = assertSignableStorageBucket(assets?.bucket || 'raw-private')
      const pages = Array.isArray(assets?.pages) ? assets?.pages ?? [] : []
      const coverPage = pages.find((p) => p.page_index === 0) ?? pages[0]
      if (!coverPage?.storage_path) continue
      const { data: signed } = await supabaseAdmin.storage
        .from(bucket)
        .createSignedUrl(coverPage.storage_path, EMAIL_COVER_URL_TTL_SECONDS)
      if (signed?.signedUrl) coverByJob.set(job.job_id, signed.signedUrl)
    }
  }

  return items.map((r) => {
    const previewJobId = r.creations?.preview_job_id as string | undefined
    const childName = resolveChildNameFromCustomization({
      customizeSnapshot: r.creations?.customize_snapshot,
    })
    return {
      name: resolvePersonalizedBookTitle({
        templateId: r.creations?.template_id,
        templateName: r.creations?.templates?.name,
        customizeSnapshot: r.creations?.customize_snapshot,
      }),
      quantity: Number(r.quantity ?? 1),
      childName: childName || undefined,
      coverImageUrl: previewJobId ? coverByJob.get(previewJobId) : undefined,
    }
  })
}

export async function finalizeOrderPayment(params: FinalizeOrderInput): Promise<FinalizeOrderResult> {
  const {
    orderId,
    customerId,
    email,
    shippingAddress = {},
    billingAddress = null,
    shippingAmountUsd = 0,
    shippingRateSnapshot = null,
    shippingMethod = null,
    shippingZoneCode = null,
    provider,
    providerRef = null,
    amount = null,
    currency = 'usd',
    cartItemIds,
    receiptItems = [],
    deferPostPaymentWork = false,
  } = params

  if (!orderId) throw new Error('Missing orderId')
  if (!customerId) throw new Error('Missing customerId for payment')
  if (!email) throw new Error('Missing email for payment')
  const normalizedCurrency = normalizeCheckoutCurrency(currency)

  const { data: existingOrder, error: existingOrderError } = await supabaseAdmin
    .from('orders')
    .select('order_id, display_id, payment_id, order_status')
    .eq('order_id', orderId)
    .maybeSingle()

  if (existingOrderError || !existingOrder?.order_id) {
    throw new Error(`Order not found: ${existingOrderError?.message || 'unknown error'}`)
  }

  const currentStatus = normalizeOrderStatus(existingOrder.order_status)
  if (currentStatus === 'shipped' || currentStatus === 'delivered' || currentStatus === 'cancelled' || currentStatus === 'refunded') {
    return {
      orderId,
      displayId: existingOrder.display_id ?? null,
      paymentId: existingOrder.payment_id ?? null,
      cartItemIds: cartItemIds ?? [],
      status: currentStatus,
      hasBookMaterials: false,
    }
  }

  if (currentStatus !== 'unpaid' && currentStatus !== 'paid' && currentStatus !== 'production') {
    throw new Error(`Order status ${existingOrder.order_status} cannot be finalized`)
  }
  const paymentOrderStatus: OrderStatus = currentStatus === 'production' ? 'production' : 'paid'

  let paymentId = existingOrder.payment_id ?? null
  const resolvedAmount = amount ?? (await computeOrderTotal(orderId, cartItemIds))

  if (!paymentId) {
    paymentId = await loadExistingPaymentId(orderId, provider, providerRef)
  }

  if (!paymentId) {
    const { data: payment, error: paymentError } = await supabaseAdmin
      .from('payments')
      .insert({
        customer_id: customerId,
        order_id: orderId,
        amount: resolvedAmount,
        currency: normalizedCurrency,
        provider,
        provider_ref: providerRef,
        status: 'succeeded',
      })
      .select('payment_id')
      .single()

    if (paymentError || !payment) {
      if (isUniqueViolation(paymentError)) {
        paymentId = await loadExistingPaymentId(orderId, provider, providerRef)
      }
    }

    if (!paymentId && (paymentError || !payment)) {
      throw new Error(`Failed to create payment: ${paymentError?.message || 'unknown error'}`)
    }
    if (!paymentId && payment?.payment_id) {
      paymentId = payment.payment_id
    }
  }

  // Ownership-overwrite detection (observability only, per approved plan v5):
  // a claim RPC may have re-assigned this order between the webhook's early
  // read and this write. We never change the write — we only log the
  // conflict so support can reconcile manually. A failed pre-read must not
  // affect the payment flow either.
  try {
    const { data: preReadOrder, error: preReadQueryError } = await supabaseAdmin
      .from('orders')
      .select('customer_id')
      .eq('order_id', orderId)
      .maybeSingle()
    if (preReadQueryError) {
      console.error('[order-ownership-conflict] pre-read failed', {
        orderId,
        provider,
        providerRef,
        error: preReadQueryError.message,
      })
    } else {
      const existingCustomerId = preReadOrder?.customer_id ?? null
      if (existingCustomerId && existingCustomerId !== customerId) {
        console.error('[order-ownership-conflict]', {
          orderId,
          existingCustomerId,
          writingCustomerId: customerId,
          provider,
          providerRef,
        })
      }
    }
  } catch (preReadError) {
    console.error('[order-ownership-conflict] pre-read failed', {
      orderId,
      provider,
      providerRef,
      error: preReadError instanceof Error ? preReadError.message : String(preReadError),
    })
  }

  const { data: paidOrder, error: orderUpdateError } = await supabaseAdmin
    .from('orders')
    .update({
      payment_id: paymentId,
      customer_id: customerId,
      email,
      shipping_address: shippingAddress,
      shipping_amount_usd: Math.max(0, Number(shippingAmountUsd ?? 0)),
      shipping_rate_snapshot: shippingRateSnapshot,
      shipping_method: shippingMethod ?? (shippingRateSnapshot?.methodCode as string | undefined) ?? null,
      shipping_zone_code: shippingZoneCode ?? (shippingRateSnapshot?.zoneCode as string | undefined) ?? null,
      billing_address: billingAddress,
      checkout_currency: normalizedCurrency,
      ...(currentStatus === 'unpaid' ? { order_status: paymentOrderStatus } : {}),
    })
    .eq('order_id', orderId)
    .eq('order_status', existingOrder.order_status)
    .select('order_id').maybeSingle()

  if (!orderUpdateError && !paidOrder) throw new Error('Order changed during payment finalisation; retry')
  if (orderUpdateError) {
    throw new Error(`Failed to update order: ${orderUpdateError.message}`)
  }

  await supabaseAdmin
    .from('order_reminder_schedules')
    .update({
      active: false,
      updated_at: new Date().toISOString(),
    })
    .eq('order_id', orderId)

  let cartUpdateQuery = supabaseAdmin
    .from('cart_items')
    .update({
      owner_type: 'customer',
      customer_id: customerId,
      anon_session_id: null,
      status: 'ordered',
      payment_id: paymentId,
      order_id: orderId,
      updated_at: new Date().toISOString(),
    })
    .eq('order_id', orderId)
    .in('status', ['cart', 'ordered'])

  if (cartItemIds && cartItemIds.length > 0) {
    cartUpdateQuery = cartUpdateQuery.in('cart_item_id', cartItemIds)
  }

  const { error: cartUpdateError } = await cartUpdateQuery
  if (cartUpdateError) {
    throw new Error(`Failed to update cart items: ${cartUpdateError.message}`)
  }

  const purchasedItems = await loadOrderItemsForFinal(orderId, cartItemIds)
  const effectiveCartItemIds = purchasedItems.map((item) => item.cart_item_id)

  const hasBookMaterials = purchasedItems.some(item => hasBookMaterialFields({
    package_type: item.current_final?.upgrade_id ? 'supreme' : item.package_type,
    edition: item.creations?.customize_snapshot?.edition,
    source: item.creations?.customize_snapshot?.source,
  }))
  if (deferPostPaymentWork) {
    return {
      orderId,
      displayId: existingOrder.display_id ?? null,
      paymentId,
      cartItemIds: effectiveCartItemIds,
      hasBookMaterials,
      status: paymentOrderStatus,
    }
  }

  try {
    const cartItemById = new Map(purchasedItems.map((item) => [item.cart_item_id, item]))
    const giftAmounts = purchasedItems.length === 1
      ? readGiftOrderAmounts(shippingRateSnapshot, normalizedCurrency, Number(purchasedItems[0].quantity))
      : null
    const emailItems =
      receiptItems.length > 0
        ? receiptItems.map((item) => ({
            name: resolvePersonalizedBookTitle({
              templateId: cartItemById.get(item.id)?.creations?.template_id ?? item.bookID,
              templateName: cartItemById.get(item.id)?.creations?.templates?.name,
              customizeSnapshot: cartItemById.get(item.id)?.creations?.customize_snapshot,
              fallbackTitle: item.bookID,
            }),
            quantity: Number(item.quantity ?? 1),
            unitPrice: giftAmounts?.unit ?? convertUsdToCurrency(Number(item.priceAtPurchase ?? 0), normalizedCurrency),
          }))
        : purchasedItems.map((item) => ({
            name: resolvePersonalizedBookTitle({
              templateId: item.creations?.template_id,
              templateName: item.creations?.templates?.name,
              customizeSnapshot: item.creations?.customize_snapshot,
            }),
            quantity: Number(item.quantity ?? 1),
            unitPrice: giftAmounts?.unit ?? convertUsdToCurrency(Number(item.price_at_purchase ?? 0), normalizedCurrency),
          }))

    const cover = await loadOrderCover(orderId).catch(() => undefined)

    const giftLine = purchasedItems.length === 1 && purchasedItems[0].creations?.customize_snapshot?.source === 'christmas-gift'
      ? purchasedItems[0] : null
    await sendOrderConfirmationEmail({
      giftFormat: giftLine?.package_type === 'digital' || giftLine?.package_type === 'softcover' ? giftLine.package_type : undefined,
      to: email,
      orderId,
      displayId: existingOrder.display_id ?? null,
      total: resolvedAmount,
      currency: normalizedCurrency,
      items: emailItems,
      customerId,
      coverImageUrl: cover?.coverImageUrl,
      coverTitle: cover?.coverTitle,
      address: {
        firstName: String(shippingAddress?.firstName ?? ''),
        lastName: String(shippingAddress?.lastName ?? ''),
        address: shippingStreet(shippingAddress),
        city: String(shippingAddress?.city ?? ''),
        zip: String(shippingAddress?.zip ?? ''),
      },
    })
  } catch (error) {
    console.error('[email] order confirmation failed', error)
  }

  // Later upgrades and independent corrections own their own production state.
  const originalPurchases = purchasedItems.filter(item =>
    !item.current_final?.upgrade_id && !item.current_final?.correction_source)
  const cartItems = originalPurchases.filter(item => item.creations?.customize_snapshot?.edition !== 'original')
  for (const item of originalPurchases) {
    if (item.creations?.customize_snapshot?.edition === 'original') {
      const { prepareOriginalBookFinal } = await import('@/lib/original-book-final')
      await prepareOriginalBookFinal(orderId, item.cart_item_id)
    }
  }

  const jobIdByCartItem = new Map<string, string>()
  for (const item of cartItems) {
    if (item.final_job_id) {
      jobIdByCartItem.set(item.cart_item_id, item.final_job_id)
    }
  }

  if (cartItems.length > 0) {
    const existingJobsByCartItem = await loadFinalJobIdsByCartItem(cartItems.map(item => item.cart_item_id))
    for (const [cartItemId, jobId] of existingJobsByCartItem.entries()) {
      if (!jobIdByCartItem.has(cartItemId)) jobIdByCartItem.set(cartItemId, jobId)
    }
  }

  const unresolvedPhysicalItems = cartItems.filter(item =>
    !isPersonalisedPdfLine(item) && item.creations?.customize_snapshot?.source !== 'christmas-gift' &&
    !jobIdByCartItem.has(item.cart_item_id))
  const reusableJobs = await loadReusableFinalJobs(unresolvedPhysicalItems)
  for (const [cartItemId, jobId] of reusableJobs) jobIdByCartItem.set(cartItemId, jobId)

  const missingJobItems = cartItems.filter(
    (item) => !jobIdByCartItem.has(item.cart_item_id)
  )
  // The only environment mode decision: after payment, at new Final creation.
  const newFinalProductionMode = missingJobItems.length > 0
    ? resolveNewFinalProductionMode(process.env.FINAL_PRODUCTION_MODE) : null
  const prepareNewArtwork = process.env.FINAL_ARTWORK_PURCHASE_ENABLED === '1'

  if (cartItems.length > 0) {
    const templateIds = Array.from(
      new Set(
        cartItems
          .map((item) => item.creations?.template_id)
          .filter((value): value is string => Boolean(value))
      )
    )

    const { data: templates, error: templateError } = await supabaseAdmin
      .from('templates')
      .select('template_id, default_config_path')
      .in('template_id', templateIds)

    if (templateError || !templates) {
      throw new Error(`Failed to load templates: ${templateError?.message || 'unknown error'}`)
    }

    const configMap = new Map(
      (templates as TemplateRow[]).map((tpl) => [tpl.template_id, tpl.default_config_path])
    )
    const configByTemplateId = new Map<string, Readonly<{
      configUrl: string
      finalPageIndices: readonly number[]
      finalOutputAssets?: Record<string, unknown>
    }>>()
    const finalPageIndicesByCartItem = new Map<string, number[]>()

    for (const item of cartItems) {
      const templateId = item.creations?.template_id
      if (!templateId) {
        throw new Error('Missing creation template')
      }
      let resolvedConfig = configByTemplateId.get(templateId)
      if (!resolvedConfig) {
        resolvedConfig = await loadStoryConfigForFinal({
          templateId,
          rawConfigPath: configMap.get(templateId) ?? null,
          includeFinalOutputMetadata: newFinalProductionMode === 'manual',
          resolveLegacyPublicUrl: (configPath) => supabaseAdmin.storage
            .from('app-templates')
            .getPublicUrl(configPath)
            .data?.publicUrl,
        })
        configByTemplateId.set(templateId, resolvedConfig)
      }
      finalPageIndicesByCartItem.set(item.cart_item_id, [...resolvedConfig.finalPageIndices])
    }

    if (missingJobItems.length > 0) {
      const jobsToInsert: Record<string, unknown>[] = []

      for (const item of missingJobItems) {
        const creation = item.creations
        if (!creation?.template_id) {
          throw new Error('Missing creation template')
        }

        const storagePath = creation?.customize_snapshot?.storagePath ?? null
        const resolvedConfig = configByTemplateId.get(creation.template_id)
        if (!resolvedConfig) throw new Error('story_config_read_failed')
        const rawTextOverrides =
          creation?.customize_snapshot?.textOverrides ??
          creation?.customize_snapshot?.text_overrides ??
          null
        const text = item.package_type ? { ...rawTextOverrides, book_type: item.package_type } : rawTextOverrides
        const isGift = creation.customize_snapshot?.source === 'christmas-gift'
        const purchased = purchasedPreviewSource(item)
        let giftArtwork: { attempt_id: string; face_asset_id: string; face_source_path: string } | null = null
        if (isGift && newFinalProductionMode === 'manual' && process.env.FINAL_ARTWORK_GIFT_ENABLED === '1') {
          const { data, error } = await supabaseAdmin.rpc('paid_gift_artwork_source', {
            p_order: orderId, p_line: item.cart_item_id, p_creation: item.creation_id, p_template: creation.template_id,
          })
          if (error) throw new Error('Could not resolve paid gift artwork source: ' + error.message)
          giftArtwork = data
        }
        const prepareArtwork = prepareNewArtwork && newFinalProductionMode === 'manual' &&
          purchased?.preview_job_id && purchased.face_source_path &&
          (isPersonalisedPdfLine(item) || (item.product_type === 'physical' && (item.package_type === 'basic' || item.package_type === 'supreme')))
        const giftLocale = isGift ? giftLanguage(rawTextOverrides?.language ?? 'en') : undefined
        if (isGift && !giftLocale) throw new Error('Invalid gift book language')
        const finalTextOverrides = giftLocale ? { ...text, language: giftLocale.production } : forceEnglishTextOverrides(text)

        const edition = purchasedBookType(item)
        jobsToInsert.push({
          owner_type: 'customer',
          customer_id: customerId,
          cart_item_id: item.cart_item_id,
          creation_id: item.creation_id,
          template_id: creation.template_id,
          job_type: 'final',
          story_language: giftLocale?.production ?? normalizeStoryLanguage(finalTextOverrides?.language),
          selected_book_type: edition,
          status: initialFinalProductionStatus(newFinalProductionMode!),
          ...(prepareArtwork || giftArtwork ? { claim_attempts: 0 } : {}),
          ...(newFinalProductionMode === 'manual' ? { output_assets: resolvedConfig.finalOutputAssets } : {}),
          input_snapshot: {
            ...(isGift ? { source: 'christmas-gift' } : {}),
            interior_artwork: !isGift && edition === 'Signature Voice' ? 'voice-final' : 'final',
            final_production_mode: newFinalProductionMode,
            ...(prepareArtwork ? { final_artwork_mode: 'purchased_preview_v1' } : {}),
            ...(giftArtwork ? { final_artwork_mode: 'book_song_v1', gift_purchase: {
              attempt_id: giftArtwork.attempt_id, face_asset_id: giftArtwork.face_asset_id,
            } } : {}),
            face_source_path: giftArtwork?.face_source_path ?? purchased?.face_source_path ?? (storagePath ? `raw-private/${storagePath}` : null),
            ...(purchased ? { purchased_preview: {
              job_id: purchased.preview_job_id, bucket: 'raw-private', cover_path: purchased.cover_path,
            } } : {}),
            config_url: resolvedConfig.configUrl,
            text_overrides: finalTextOverrides,
            params: creation?.customize_snapshot?.params ?? null,
          },
        })
      }

      const { data: jobs, error: jobsError } = await supabaseAdmin
        .from('jobs')
        .insert(jobsToInsert)
        .select('job_id, cart_item_id')

      if (jobsError || !jobs) {
        if (!isUniqueViolation(jobsError)) {
          throw new Error(`Failed to create final jobs: ${jobsError?.message || 'unknown error'}`)
        }
        const conflictedCartItemIds = missingJobItems.map((item) => item.cart_item_id)
        const existingJobsByCartItem = await loadFinalJobIdsByCartItem(conflictedCartItemIds)
        for (const [cartItemId, jobId] of existingJobsByCartItem.entries()) {
          jobIdByCartItem.set(cartItemId, jobId)
        }
      } else {
        for (const job of jobs) {
          if (!job?.cart_item_id) continue
          jobIdByCartItem.set(job.cart_item_id, job.job_id)
        }
      }

    }

    // A concurrent callback may already have selected a different valid job.
    // The first persisted binding owns the line on every retry.
    for (const item of cartItems) {
      if (item.final_job_id) continue
      const jobId = jobIdByCartItem.get(item.cart_item_id)
      if (!jobId) throw new Error(`Failed to resolve final job for cart item ${item.cart_item_id}`)
      const bound = await supabaseAdmin.from('cart_items')
        .update({ final_job_id: jobId, updated_at: new Date().toISOString() })
        .eq('cart_item_id', item.cart_item_id).is('final_job_id', null)
        .select('final_job_id').maybeSingle()
      if (bound.error) throw new Error(`Failed to bind Final: ${bound.error.message}`)
      if (!bound.data) {
        const winner = await supabaseAdmin.from('cart_items').select('final_job_id')
          .eq('cart_item_id', item.cart_item_id).single()
        if (winner.error || !winner.data?.final_job_id) throw new Error('Final binding could not be confirmed')
        jobIdByCartItem.set(item.cart_item_id, winner.data.final_job_id)
      }
    }

    const allJobIds = Array.from(jobIdByCartItem.values()).filter(Boolean)
    const { data: frozenJobs, error: frozenJobsError } = await supabaseAdmin
      .from('jobs')
      .select('job_id, cart_item_id, input_snapshot, output_assets, upgrade_id')
      .in('job_id', allJobIds)
    if (frozenJobsError) throw new Error('Failed to read frozen Final production')
    const frozenJobById = new Map((frozenJobs ?? []).map((row) => [row.job_id, row]))
    const existingFinalJobsByJobId = new Map<string, { final_job_id: string }>()
    if (allJobIds.length > 0) {
      const { data: existingFinalJobs } = await supabaseAdmin
        .from('final_jobs')
        .select('final_job_id, job_id')
        .in('job_id', allJobIds)

      for (const finalJob of existingFinalJobs ?? []) {
        if (finalJob.job_id && finalJob.final_job_id) {
          existingFinalJobsByJobId.set(finalJob.job_id, { final_job_id: finalJob.final_job_id })
        }
      }
    }

    for (const item of cartItems) {
      const jobId = jobIdByCartItem.get(item.cart_item_id)
      const creation = item.creations
      const frozenJob = jobId ? frozenJobById.get(jobId) : null
      if (jobId && !frozenJob) throw new Error('Frozen Final job not found')
      if (frozenJob?.upgrade_id || frozenJob?.input_snapshot?.correction_source) continue
      const productionMode = getFrozenFinalProductionMode(frozenJob?.input_snapshot)
      const pageIndices = productionMode === 'manual'
        ? parseFinalPageMetadataContract({ outputAssets: frozenJob?.output_assets, totalPages: FINAL_PAGE_SOURCE_COUNT }).pages.map((page) => page.page_index)
        : finalPageIndicesByCartItem.get(item.cart_item_id) ?? []
      if (!jobId || !creation?.template_id || !pageIndices.length) continue

      let finalJobId = existingFinalJobsByJobId.get(jobId)?.final_job_id ?? null
      if (!finalJobId) {
        // Recovery of a shared in-flight job must keep its original review owner.
        const ownerItemId = frozenJob?.cart_item_id ?? item.cart_item_id
        let ownerOrderId = orderId
        if (ownerItemId !== item.cart_item_id) {
          const owner = await supabaseAdmin.from('cart_items').select('order_id')
            .eq('cart_item_id', ownerItemId).single()
          if (owner.error || !owner.data?.order_id) throw new Error('Final review owner could not be resolved')
          ownerOrderId = owner.data.order_id
        }
        const { data: finalJob, error: finalJobError } = await supabaseAdmin
          .from('final_jobs')
          .insert({
            job_id: jobId,
            order_id: ownerOrderId,
            cart_item_id: ownerItemId,
            creation_id: item.creation_id,
            template_id: creation.template_id,
            status: initialFinalProductionStatus(productionMode),
            review_status: 'pending',
            pdf_only: isPersonalisedPdfLine(item),
            total_pages: pageIndices.length,
            approved_pages: 0,
            updated_at: new Date().toISOString(),
          })
          .select('final_job_id')
          .single()

        if (finalJobError || !finalJob?.final_job_id) {
          if (isUniqueViolation(finalJobError)) {
            const { data: existingFinalJob } = await supabaseAdmin
              .from('final_jobs')
              .select('final_job_id')
              .eq('job_id', jobId)
              .maybeSingle()
            finalJobId = existingFinalJob?.final_job_id ? String(existingFinalJob.final_job_id) : null
          }
        }

        if (!finalJobId && (finalJobError || !finalJob?.final_job_id)) {
          throw new Error(`Failed to create final review job: ${finalJobError?.message || 'unknown error'}`)
        }
        if (!finalJobId && finalJob?.final_job_id) {
          finalJobId = String(finalJob.final_job_id)
        }
      }
      if (!finalJobId) {
        throw new Error('Failed to resolve final review job')
      }
      existingFinalJobsByJobId.set(jobId, { final_job_id: finalJobId })
      const resolvedFinalJobId = finalJobId

      const { data: existingPages, error: existingPagesError } = await supabaseAdmin
        .from('final_job_pages')
        .select('page_index')
        .eq('final_job_id', resolvedFinalJobId)

      if (existingPagesError) {
        throw new Error(`Failed to load final review pages: ${existingPagesError.message}`)
      }

      const existingPageIndices = new Set((existingPages ?? []).map((page) => Number(page.page_index)))
      const missingPageRows = pageIndices
        .filter((pageIndex) => !existingPageIndices.has(pageIndex))
        .map((pageIndex) => ({
          final_job_id: resolvedFinalJobId,
          page_index: pageIndex,
          status: initialFinalProductionStatus(productionMode),
          updated_at: new Date().toISOString(),
        }))

      if (missingPageRows.length > 0) {
        const { error: pagesError } = await supabaseAdmin
          .from('final_job_pages')
          .upsert(missingPageRows, { onConflict: 'final_job_id,page_index', ignoreDuplicates: true })
        if (pagesError) {
          throw new Error(`Failed to create final review pages: ${pagesError.message}`)
        }
      }
      // The Worker must see the purchased binding and all review slots on its first claim.
      // A completed run returns to manual_pending with a positive claim count.
      const artworkMode = frozenJob?.input_snapshot?.final_artwork_mode
      if ((artworkMode === 'purchased_preview_v1' || artworkMode === 'book_song_v1') &&
          frozenJob?.cart_item_id === item.cart_item_id) {
        const { error } = await supabaseAdmin.from('jobs').update({ status: 'queued' })
          .eq('job_id', jobId).eq('status', 'manual_pending').eq('claim_attempts', 0)
        if (error) throw new Error(`Failed to queue purchased artwork: ${error.message}`)
      }
    }
  }

  // Buy Again may attach an already released Final without a new release event.
  const { data: progress, error: progressError } = await supabaseAdmin.rpc('set_order_book_progress', { p_order_id: orderId })
  if (progressError) throw new Error('Could not reconcile purchased book progress: ' + progressError.message)
  const completedOrderStatus = progress === 'printing' ? 'production' : paymentOrderStatus

  return {
    orderId,
    displayId: existingOrder.display_id ?? null,
    paymentId,
    cartItemIds: effectiveCartItemIds,
    hasBookMaterials,
    status: completedOrderStatus,
  }
}
