import { isFinalJobReleased } from '@/lib/final-job-release'
import { isScopedFinalPdf } from '@/lib/final-review-artifact-paths'
import { hasSingleFinalOrderLine } from '@/lib/final-review-batch-approval'
import { isPaidLikeOrderStatus, normalizeOrderStatus } from '@/lib/order-status'
import { purchasedLineEdition } from '@/lib/package-pricing'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import type { BookPackageType } from '@/types'

export { isFinalJobReleased }

type PurchaseState = 'purchased' | 'refunded' | 'unpurchased'

type ReleasedFinalPdfAsset = {
  finalJobId: string
  printReleased: boolean
  releasedLines?: ReadonlySet<string>
  hardcoverSource?: boolean
  creationId: string | null
  orderId: string
  cartItemId: string
  pdfPath: string
}

export type PurchaseSummary = {
  purchaseState: PurchaseState
  latestOrderId: string | null
  latestOrderDisplayId: string | null
  latestOrderStatus: string | null
  latestPackageType: BookPackageType | 'softcover' | 'digital' | null
  finalJobId: string | null
  finalReady: boolean
  finalReviewStatus: string | null
  finalReleasedAt: string | null
}

type CreationPhotoLockState = {
  purchaseState: PurchaseState
  hasCartAttachment: boolean
  hasMultipleCartLines: boolean
}

type CartPurchaseRow = {
  cart_item_id: string
  creation_id: string | null
  order_id: string | null
  final_job_id: string | null
  product_type: string | null
  package_type: string | null
  status: string | null
  created_at: string | null
}

type OrderPurchaseRow = {
  order_id: string
  display_id: string | null
  order_status: string | null
  created_at: string | null
}

type FinalJobSummaryRow = {
  final_job_id: string
  creation_id: string | null
  order_id: string | null
  review_status: string | null
  released_at: string | null
  pdf_path: string | null
  status: string | null
  created_at: string | null
}

type PurchaseEntry = {
  cartItem: CartPurchaseRow
  order: OrderPurchaseRow
}

function classifyPurchaseState(orderRows: Array<{ order_status?: string | null }>): PurchaseState {
  if (orderRows.some((row) => isPaidLikeOrderStatus(row.order_status))) return 'purchased'
  if (orderRows.some((row) => normalizeOrderStatus(row.order_status) === 'refunded')) return 'refunded'
  return 'unpurchased'
}

export function getEmptyPurchaseSummary(): PurchaseSummary {
  return {
    purchaseState: 'unpurchased',
    latestOrderId: null,
    latestOrderDisplayId: null,
    latestOrderStatus: null,
    latestPackageType: null,
    finalJobId: null,
    finalReady: false,
    finalReviewStatus: null,
    finalReleasedAt: null,
  }
}

// Cart switches already know which creation is attached. Embed order status
// with a left join so unattached-to-order cart rows still count as photo locks.
// Never infer "unpaid" from a missing relation. The RPC locks and rechecks it.
export async function loadCartFormatLockState(creationId: string): Promise<CreationPhotoLockState> {
  const {data, error} = await supabaseAdmin.from('cart_items')
    .select('order_id,orders!orders_checkout_id_fkey(order_status)')
    .eq('creation_id', creationId)
  if (error) throw new Error('Cannot read linked order state')
  const rows = data ?? []
  const orders = rows.flatMap(row => {
    if (!row.order_id) return []
    const order = Array.isArray(row.orders) ? row.orders[0] : row.orders
    if (!order?.order_status) throw new Error('Missing linked order state')
    return [order]
  })
  return {purchaseState: classifyPurchaseState(orders), hasCartAttachment: rows.length > 0, hasMultipleCartLines: rows.length > 1}
}

export async function loadCreationPhotoLockState(
  creationId: string
): Promise<CreationPhotoLockState> {
  const { data: cartItems, error: cartItemsError } = await supabaseAdmin
    .from('cart_items')
    .select('cart_item_id, order_id, status')
    .eq('creation_id', creationId)

  if (cartItemsError) {
    throw new Error(`Failed to load creation cart state: ${cartItemsError.message}`)
  }

  const rows = cartItems ?? []
  const orderIds = Array.from(
    new Set(
      rows
        .map((item) => (item.order_id ? String(item.order_id) : null))
        .filter((orderId): orderId is string => Boolean(orderId))
    )
  )

  if (!orderIds.length) {
    return {
      purchaseState: 'unpurchased',
      hasCartAttachment: rows.length > 0,
      hasMultipleCartLines: rows.length > 1,
    }
  }

  const { data: orders, error: ordersError } = await supabaseAdmin
    .from('orders')
    .select('order_status')
    .in('order_id', orderIds)

  if (ordersError) {
    throw new Error(`Failed to load creation order state: ${ordersError.message}`)
  }

  return {
    purchaseState: classifyPurchaseState(orders ?? []),
    hasMultipleCartLines: rows.length > 1,
    // Add-to-Cart is the commit boundary for photo selection, including draft cart rows.
    hasCartAttachment: rows.length > 0,
  }
}

async function ownsReleasedPdf(job: { job_id: string; order_id: string; final_job_id: string; cart_item_id: string }, path: string) {
  if (isScopedFinalPdf({ orderId: job.order_id, finalJobId: job.final_job_id }, path)) return true
  const workerPath = /^jobs\/\d{4}\/\d{2}\/\d{2}\/([^/]+)\/(?:attempt_\d+\/)?output\/final_book\.pdf$/.exec(path)
  if (workerPath) return workerPath[1] === job.job_id
  return path === `orders/${job.order_id}/final/pdf/final.pdf` && await hasSingleFinalOrderLine(job.order_id, job.cart_item_id)
}

export async function loadReleasedFinalPdfAssetsByJobId(
  jobIds: string[],
  customerLines: ReadonlyArray<{ orderId: string; itemId: string; jobId: string | null }> = [],
): Promise<Map<string, ReleasedFinalPdfAsset>> {
  const assetsByJobId = new Map<string, ReleasedFinalPdfAsset>()
  const uniqueJobIds = Array.from(new Set(jobIds.filter(Boolean)))
  if (!uniqueJobIds.length) return assetsByJobId

  const { data: finalJobs, error: finalJobsError } = await supabaseAdmin
    .from('final_jobs')
    .select('job_id,final_job_id,upgrade_id,order_id,cart_item_id,creation_id,pdf_path,review_status,released_at,print_status,print_released_at,proof_revision,prints:final_print_artifacts!final_print_artifacts_final_job_id_fkey(cart_item_id,proof_revision,status)')
    .in('job_id', uniqueJobIds)

  if (finalJobsError) {
    throw new Error(`Failed to load released Final PDF assets: ${finalJobsError.message}`)
  }

  for (const finalJob of finalJobs ?? []) {
    const jobId = String(finalJob.job_id || '')
    const pdfPath = String(finalJob.pdf_path || '')
    if (finalJob.upgrade_id && !isFinalJobReleased(finalJob) && !pdfPath &&
        customerLines.some(line => line.jobId === jobId && line.orderId === finalJob.order_id && line.itemId === finalJob.cart_item_id)) {
      const receipt = await supabaseAdmin.from('book_upgrades')
        .select('source_final_id,proof:final_proof_releases(pdf_path,source:final_jobs!final_proof_releases_final_job_id_fkey(order_id,creation_id,job_id,final_job_id,cart_item_id))')
        .eq('upgrade_id', finalJob.upgrade_id).eq('cart_item_id', finalJob.cart_item_id)
        .eq('source_package', 'basic').eq('target_package', 'supreme').not('paid_at', 'is', null).maybeSingle()
      if (receipt.error) throw new Error('Could not load the delivered Hardcover proof')
      const proof = Array.isArray(receipt.data?.proof) ? receipt.data.proof[0] : receipt.data?.proof
      const source = Array.isArray(proof?.source) ? proof.source[0] : proof?.source
      if (receipt.data && source && source.final_job_id === receipt.data.source_final_id && source.order_id &&
          finalJob.creation_id && source.creation_id === finalJob.creation_id &&
          typeof proof?.pdf_path === 'string' && await ownsReleasedPdf(source, proof.pdf_path)) {
        assetsByJobId.set(jobId, { orderId: finalJob.order_id, cartItemId: finalJob.cart_item_id,
          finalJobId: receipt.data.source_final_id, creationId: finalJob.creation_id, pdfPath: proof.pdf_path,
          hardcoverSource: true, printReleased: false })
      }
      continue
    }
    if (!jobId || !pdfPath || !isFinalJobReleased(finalJob)) continue
    const { order_id: orderId, final_job_id: finalJobId, cart_item_id: cartItemId } = finalJob
    if (!await ownsReleasedPdf(finalJob, pdfPath)) continue
    assetsByJobId.set(jobId, { finalJobId, orderId, cartItemId, creationId: finalJob.creation_id, pdfPath,
      releasedLines: new Set((finalJob.prints ?? [])
        .filter((row: { status: string; proof_revision: number }) =>
          row.status === 'released' && row.proof_revision === finalJob.proof_revision)
        .map((row: { cart_item_id: string }) => row.cart_item_id)),
      printReleased: Boolean(finalJob.print_released_at || finalJob.print_status === 'released'),
    })
  }

  return assetsByJobId
}

export async function loadPurchaseSummaryByCreation(creationIds: string[]): Promise<Map<string, PurchaseSummary>> {
  const summaryByCreation = new Map<string, PurchaseSummary>()
  const uniqueCreationIds = Array.from(new Set(creationIds.filter(Boolean)))
  if (!uniqueCreationIds.length) return summaryByCreation

  const cartItemsQuery = supabaseAdmin
    .from('cart_items')
    .select('cart_item_id, creation_id, order_id, final_job_id, product_type, package_type, status, created_at')
    .in('creation_id', uniqueCreationIds)

  const finalJobsQuery = supabaseAdmin
    .from('final_jobs')
    .select('final_job_id, creation_id, order_id, review_status, released_at, pdf_path, status, created_at')
    .in('creation_id', uniqueCreationIds)

  const [
    { data: cartItems, error: cartItemsError },
    { data: finalJobs, error: finalJobsError },
  ] = await Promise.all([cartItemsQuery, finalJobsQuery])

  if (cartItemsError) {
    throw new Error(`Failed to load creation cart items: ${cartItemsError.message}`)
  }

  const linkedCartItems = ((cartItems ?? []) as CartPurchaseRow[]).filter((item) => item.creation_id && item.order_id)
  const orderIds = Array.from(new Set(linkedCartItems.map((item) => item.order_id).filter(Boolean)))
  const orderById = new Map<string, OrderPurchaseRow>()

  if (orderIds.length > 0) {
    const { data: orders, error: ordersError } = await supabaseAdmin
      .from('orders')
      .select('order_id, display_id, order_status, created_at')
      .in('order_id', orderIds)

    if (ordersError) {
      throw new Error(`Failed to load creation orders: ${ordersError.message}`)
    }

    for (const order of (orders ?? []) as OrderPurchaseRow[]) {
      if (order.order_id) orderById.set(String(order.order_id), order)
    }
  }

  if (finalJobsError) {
    throw new Error(`Failed to load creation Final jobs: ${finalJobsError.message}`)
  }

  const finalJobByCreation = new Map<string, FinalJobSummaryRow>()
  for (const finalJob of (finalJobs ?? []) as FinalJobSummaryRow[]) {
    const creationId = String(finalJob.creation_id || '')
    if (!creationId) continue
    const current = finalJobByCreation.get(creationId)
    const isReady = isFinalJobReleased(finalJob)
    const currentReady = isFinalJobReleased(current)
    const createdAt = Date.parse(String(finalJob.created_at || '')) || 0
    const currentCreatedAt = Date.parse(String(current?.created_at || '')) || 0
    if (!current || (isReady && !currentReady) || (isReady === currentReady && createdAt > currentCreatedAt)) {
      finalJobByCreation.set(creationId, finalJob)
    }
  }

  for (const creationId of uniqueCreationIds) {
    const rows = linkedCartItems
      .filter((item) => item.creation_id === creationId)
      .map((item) => ({
        cartItem: item,
        order: orderById.get(String(item.order_id || '')),
      }))
      .filter((entry): entry is PurchaseEntry => Boolean(entry.order?.order_id))

    const orderRows = rows.map((entry) => entry.order)
    const purchaseState = classifyPurchaseState(orderRows)
    const eligibleRows = rows.filter((entry) => {
      if (purchaseState === 'purchased') return isPaidLikeOrderStatus(entry.order.order_status)
      if (purchaseState === 'refunded') return normalizeOrderStatus(entry.order.order_status) === 'refunded'
      return false
    })
    const latest = eligibleRows
      .slice()
      .sort((a, b) => {
        const aTime = Date.parse(String(a.order.created_at || a.cartItem.created_at || '')) || 0
        const bTime = Date.parse(String(b.order.created_at || b.cartItem.created_at || '')) || 0
        return bTime - aTime
      })[0]

    const finalJob = finalJobByCreation.get(creationId)
    summaryByCreation.set(creationId, {
      purchaseState,
      latestOrderId: latest?.order.order_id ?? null,
      latestOrderDisplayId: latest?.order.display_id ?? null,
      latestOrderStatus: latest?.order.order_status ?? null,
      latestPackageType: purchasedLineEdition(latest?.cartItem.product_type, latest?.cartItem.package_type) ?? null,
      finalJobId: finalJob?.final_job_id ?? null,
      finalReady: isFinalJobReleased(finalJob),
      finalReviewStatus: finalJob?.review_status ?? null,
      finalReleasedAt: finalJob?.released_at ?? null,
    })
  }

  return summaryByCreation
}
