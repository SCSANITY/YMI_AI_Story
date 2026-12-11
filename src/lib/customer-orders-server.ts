import 'server-only'
import { paidTotals, paidUpgrade } from '@/lib/order-upgrade-payment'
import { readGiftOrderAmounts } from '@/lib/christmas-gift-pricing'
import { isGiftCreation, scopedSongPath } from '@/lib/gift-song'

import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { readOrderShippingDetails } from '@/lib/order-shipping-server'
import type { ShippingDetails } from '@/lib/order-shipping'
import { createSignedStorageUrlMap } from '@/lib/storage-signing'
import { createGeneratedPreviewCoverMap, getGeneratedPreviewCover } from '@/lib/order-covers'
import {
  getDisplayUnitPrice,
  getOrderCheckoutCurrency,
  getOrderDisplayCurrency,
  getOrderDisplayTotal,
} from '@/lib/order-display'
import {
  buildPersonalizedBookPdfFileName,
  resolveFinalJobDisplayTitle,
  resolvePersonalizedBookTitle,
} from '@/lib/personalized-book-title'
import { loadReleasedFinalPdfAssetsByJobId } from '@/lib/purchase-state'
import { isPaidLikeOrderStatus } from '@/lib/order-status'
import { digitalOrderStage, getOrderProgress } from '@/lib/order-progress'

const STORAGE_BUCKET = 'raw-private'
const FINAL_PDF_SIGN_TTL_SECONDS = 60 * 60

const CUSTOMER_ORDER_SELECT = `
  order_id,
  display_id,
  order_status,
  book_progress,
  payment_id,
  checkout_currency,
  discount_amount_usd,
  shipping_discount_amount_usd,
  applied_product_discount_instrument_id,
  applied_shipping_discount_instrument_id,
  shipping_amount_usd,
  shipping_rate_snapshot,
  shipping_method,
  shipping_zone_code,
  tracking_number,
  tracking_carrier,
  tracking_url,
  logistics_note,
  shipped_at,
  delivered_at,
  logistics_updated_at,
  created_at,
  customer_id,
  email,
  shipping_address,
  billing_address,
  cart_items:cart_items!orders_checkout_id_fkey (
    cart_item_id,
    owner_type,
    anon_session_id,
    customer_id,
    status,
    creation_id,
    final_job_id,
    product_type,
    package_type,
    quantity,
    price_at_purchase,
    book_upgrades(currency,amount_minor,paid_at),
    creations:creations (
      creation_id,
      template_id,
      customize_snapshot,
      preview_job_id,
      templates:templates (
        template_id,
        name,
        description,
        cover_image_path,
        story_type
      )
    )
  )
`

type OrderReference = {
  column: 'order_id' | 'display_id'
  value: string
}

type LoadCustomerOrdersOptions =
  | { customerId: string; reference?: never; limit?: number }
  | { customerId?: never; reference: OrderReference; limit?: never }

export class CustomerOrderReadError extends Error {
  status: number

  constructor(message: string, status = 500) {
    super(message)
    this.name = 'CustomerOrderReadError'
    this.status = status
  }
}

function uniqueStrings(values: unknown[]) {
  return Array.from(
    new Set(
      values
        .map((value) => String(value ?? '').trim())
        .filter(Boolean)
    )
  )
}

function firstRelation<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null
}

export async function loadCustomerOrders(options: LoadCustomerOrdersOptions) {
  let query = supabaseAdmin
    .from('orders')
    .select(CUSTOMER_ORDER_SELECT, { count: 'exact' })
    .order('created_at', { ascending: false })

  if (options.reference) {
    query = query.eq(options.reference.column, options.reference.value)
  } else {
    query = query.eq('customer_id', options.customerId)
    if (options.limit) query = query.limit(options.limit)
  }

  const { data, error, count } = await query
  if (error) {
    throw new CustomerOrderReadError('Failed to load orders')
  }

  const orderRows = data ?? []
  const digitalOrderIds = new Set(orderRows.filter(order => {
    const lines = (order.cart_items ?? []).filter(item => item.status === 'ordered')
    return lines.length > 0 && lines.every(item => item.product_type === 'ebook' && item.package_type === 'digital')
  }).map(order => order.order_id))
  // Only these anomalous list rows need release evidence. Normal lists still
  // perform no Final read or PDF signing.
  const legacyDigital = new Set(orderRows.filter(order => digitalOrderIds.has(order.order_id)
    && ['production','shipped','delivered'].includes(order.order_status)).map(order => order.order_id))
  // Detail only: list/Home reads never gain per-order logistics queries or provider calls.
  const shippingByOrderId = new Map<string,ShippingDetails>()
  const shippingReads = options.reference
    ? Promise.all(orderRows.filter((order)=>!digitalOrderIds.has(order.order_id) && ['shipped','delivered'].includes(order.order_status)).map(async(order)=>{
      shippingByOrderId.set(order.order_id,await readOrderShippingDetails(order.order_id,order.tracking_number))
    }))
    : Promise.resolve([])
  const paymentIds = uniqueStrings(orderRows.map((order) => order.payment_id))
  const paymentMap = new Map<string, { amount: number; currency: string }>()

  if (paymentIds.length > 0) {
    const { data: payments, error: paymentError } = await supabaseAdmin
      .from('payments')
      .select('payment_id, amount, currency')
      .in('payment_id', paymentIds)

    if (paymentError) {
      throw new CustomerOrderReadError('Failed to load order payments')
    }

    for (const payment of payments ?? []) {
      if (!payment.payment_id) continue
      paymentMap.set(payment.payment_id, {
        amount: Number(payment.amount ?? 0),
        currency: String(payment.currency ?? 'USD'),
      })
    }
  }

  const jobIds = uniqueStrings(
    orderRows.flatMap((order) =>
      (order.cart_items ?? []).map((item) =>
        firstRelation(item.creations)?.preview_job_id
      )
    )
  )
  const downloadLines = orderRows.filter(order => isPaidLikeOrderStatus(order.order_status)
    && (options.reference || legacyDigital.has(order.order_id))).flatMap(order =>
        (order.cart_items ?? [])
          .filter(item => item.status === 'ordered' && item.final_job_id)
          .map(item => ({ orderId: order.order_id, item }))
      )
  const finalJobIds = uniqueStrings(downloadLines.map(({ item }) => item.final_job_id))

  const [previewCoverMap, finalPdfAssetsByJobId] = await Promise.all([
    createGeneratedPreviewCoverMap(jobIds),
    loadReleasedFinalPdfAssetsByJobId(finalJobIds, options.reference ? downloadLines.map(({ orderId, item }) => ({
      orderId, itemId: item.cart_item_id, jobId: item.final_job_id ?? null,
    })) : []),
  ])

  const finalPdfRequests: Array<{
    key: string
    bucket: string
    path: string
    expiresIn: number
    options: { download: string }
  }> = []

  const publishedLines = new Set<string>()
  const printedLines = new Set<string>()
  for (const { orderId, item } of downloadLines) {
    const asset = item.final_job_id && finalPdfAssetsByJobId.get(item.final_job_id)
    if (!asset) continue
    // A repeat purchase can point to a prior Final of the same creation.
    const matchesBook = asset.creationId
      ? asset.creationId === item.creation_id
      : asset.orderId === orderId && asset.cartItemId === item.cart_item_id
    if (!matchesBook || (asset.hardcoverSource && (asset.orderId !== orderId || asset.cartItemId !== item.cart_item_id))) continue
    if (!asset.hardcoverSource) publishedLines.add(item.cart_item_id)
    // A reusable customer PDF does not establish print release for a repeat purchase.
    if (asset.releasedLines?.has(item.cart_item_id) ||
        (asset.orderId === orderId && asset.cartItemId === item.cart_item_id && asset.printReleased)) {
      printedLines.add(item.cart_item_id)
    }
    if (!options.reference) continue
    const title = resolveFinalJobDisplayTitle({ creations: firstRelation(item.creations) })
    if (isGiftCreation(item.creations)) {
      if (asset.orderId !== orderId || asset.cartItemId !== item.cart_item_id) continue
      const proof = await supabaseAdmin.from('final_proof_releases').select('final_job_id,output_assets')
        .eq('final_job_id',asset.finalJobId).eq('pdf_path',asset.pdfPath).maybeSingle()
      if (proof.error) throw new CustomerOrderReadError('Could not load the gift delivery')
      const path = scopedSongPath(proof.data?.output_assets?.gift_song_path,orderId,asset.finalJobId)
      if (!path) continue
      finalPdfRequests.push({key:item.cart_item_id + ':song',bucket:STORAGE_BUCKET,path,
        expiresIn:FINAL_PDF_SIGN_TTL_SECONDS,options:{download:'Christmas song.mp3'}})
    }
    finalPdfRequests.push({
      key: item.cart_item_id,
      bucket: STORAGE_BUCKET,
      path: asset.pdfPath,
      expiresIn: FINAL_PDF_SIGN_TTL_SECONDS,
      options: { download: buildPersonalizedBookPdfFileName(title) },
    })
  }

  const [finalPdfUrlMap] = await Promise.all([createSignedStorageUrlMap(finalPdfRequests), shippingReads])
  const orders = orderRows.map((order) => {
    const items = order.cart_items ?? []
    const baseUsdTotal = items.reduce((sum, item) => {
      return sum + Number(item.price_at_purchase ?? 0) * Number(item.quantity ?? 1)
    }, 0)
    const payment = order.payment_id ? paymentMap.get(order.payment_id) ?? null : null
    const checkoutCurrency = getOrderCheckoutCurrency(order.checkout_currency)
    const displayCurrency = getOrderDisplayCurrency(order.checkout_currency, payment?.currency)
    const giftAmounts = items.length === 1
      ? readGiftOrderAmounts(order.shipping_rate_snapshot, displayCurrency, Number(items[0].quantity))
      : null
    const displayTotal = (!payment && giftAmounts) ? giftAmounts.total : getOrderDisplayTotal({
      baseUsdTotal,
      discountUsd: Number(order.discount_amount_usd ?? 0),
      shippingUsd: Number(order.shipping_amount_usd ?? 0),
      shippingDiscountUsd: Number(order.shipping_discount_amount_usd ?? 0),
      checkoutCurrency,
      paymentAmount: payment?.amount ?? null,
      paymentCurrency: payment?.currency,
    })
    const firstItem = items[0] ?? null
    const firstCreation = firstRelation(firstItem?.creations)
    const cover = getGeneratedPreviewCover(
      previewCoverMap,
      firstCreation?.preview_job_id ?? null
    )
    const detailedItems = items.map((item) => {
      const creation = firstRelation(item.creations)
      const template = firstRelation(creation?.templates)
      const itemCover = getGeneratedPreviewCover(
        previewCoverMap,
        creation?.preview_job_id ?? null
      )
      const itemName = resolvePersonalizedBookTitle({
        templateId: creation?.template_id,
        templateName: template?.name,
        customizeSnapshot: creation?.customize_snapshot,
      })
      const quantity = Number(item.quantity ?? 1)
      const displayUnitPrice = giftAmounts?.unit ?? getDisplayUnitPrice(
        Number(item.price_at_purchase ?? 0),
        displayCurrency
      )
      return {
        cart_item_id: item.cart_item_id,
        creation_id: item.creation_id,
        package_type: item.package_type ?? null,
        upgrade: paidUpgrade(item.book_upgrades),
        quantity,
        price_at_purchase: item.price_at_purchase ?? null,
        display_unit_price: displayUnitPrice,
        display_line_total: displayUnitPrice * quantity,
        display_currency: displayCurrency,
        template_name: itemName,
        product_type: item.product_type,
        pdf_published: publishedLines.has(item.cart_item_id),
        print_released: printedLines.has(item.cart_item_id),
        final_song_url: finalPdfUrlMap.get(item.cart_item_id + ':song') ?? null,
        final_pdf_url: finalPdfUrlMap.get(item.cart_item_id) ?? null,
        cover_url: itemCover.url,
        preview_cover_url: itemCover.url,
        cover_status: itemCover.status,
        preview_cover_status: itemCover.status,
      }
    })

    const settledUpgrades = detailedItems.flatMap(item => item.upgrade ? [item.upgrade] : [])
    const purchasedItems = items.filter(item => item.status === 'ordered')
    const pdfOrderStage = digitalOrderIds.has(order.order_id)
      ? digitalOrderStage(order.order_status, order.book_progress, purchasedItems.every(item => publishedLines.has(item.cart_item_id)))
      : null
    const progress = options.reference ? getOrderProgress(order.order_status, purchasedItems
      .map(item => ({
        productType: item.product_type,
        packageType: item.package_type,
        published: publishedLines.has(item.cart_item_id),
        printReleased: printedLines.has(item.cart_item_id),
      })), order.book_progress) : null
    return {
      order_id: order.order_id,
      gift_checkout: giftAmounts !== null,
      display_id: order.display_id ?? null,
      order_status: order.order_status,
      book_progress: order.book_progress,
      progress,
      pdf_order_stage: pdfOrderStage,
      payment_id: order.payment_id ?? null,
      customer_id: order.customer_id ?? null,
      created_at: order.created_at,
      email: order.email ?? null,
      total: displayTotal,
      paid_totals: payment && settledUpgrades.length ? paidTotals(payment.amount,displayCurrency,settledUpgrades) : undefined,
      checkout_currency: checkoutCurrency,
      discount_amount_usd: Number(order.discount_amount_usd ?? 0),
      shipping_discount_amount_usd: Number(order.shipping_discount_amount_usd ?? 0),
      applied_product_discount_instrument_id:
        order.applied_product_discount_instrument_id ?? null,
      applied_shipping_discount_instrument_id:
        order.applied_shipping_discount_instrument_id ?? null,
      shipping_amount_usd: Number(order.shipping_amount_usd ?? 0),
      shipping_rate_snapshot: order.shipping_rate_snapshot ?? null,
      shipping_method: order.shipping_method ?? null,
      shipping_zone_code: order.shipping_zone_code ?? null,
      tracking_number: order.tracking_number ?? null,
      tracking_carrier: order.tracking_carrier ?? null,
      tracking_url: order.tracking_url ?? null,
      logistics_note: order.logistics_note ?? null,
      shipped_at: order.shipped_at ?? null,
      delivered_at: order.delivered_at ?? null,
      logistics_updated_at: order.logistics_updated_at ?? null,
      shipping_details: shippingByOrderId.get(order.order_id) ?? null,
      display_currency: displayCurrency,
      display_total: displayTotal,
      final_pdf_url: detailedItems.length === 1 ? detailedItems[0].final_pdf_url : null,
      item_count: items.length,
      cover_url: cover.url,
      cover_status: cover.status,
      cover_cart_item_id: firstItem?.cart_item_id ?? null,
      first_item_name: firstItem
        ? resolvePersonalizedBookTitle({
            templateId: firstCreation?.template_id,
            templateName: firstRelation(firstCreation?.templates)?.name,
            customizeSnapshot: firstCreation?.customize_snapshot,
          })
        : null,
      shipping_address: order.shipping_address ?? null,
      billing_address: order.billing_address ?? null,
      items: detailedItems,
    }
  })

  return { orders, count: count ?? orders.length }
}

type CustomerOrderReadModel = Awaited<
  ReturnType<typeof loadCustomerOrders>
>['orders'][number]

export function toCustomerOrderSummary(order: CustomerOrderReadModel) {
  return {
    order_id: order.order_id,
    gift_checkout: order.gift_checkout,
    display_id: order.display_id,
    order_status: order.order_status,
    book_progress: order.book_progress,
    pdf_order_stage: order.pdf_order_stage,
    created_at: order.created_at,
    total: order.total,
    paid_totals: order.paid_totals,
    display_currency: order.display_currency,
    item_count: order.item_count,
    cover_url: order.cover_url,
    cover_status: order.cover_status,
    cover_cart_item_id: order.cover_cart_item_id,
    first_item_name: order.first_item_name,
    more_covers: order.items.slice(1, 3).map(({cart_item_id, cover_url, cover_status}) => ({
      cart_item_id, cover_url, cover_status,
    })),
  }
}
