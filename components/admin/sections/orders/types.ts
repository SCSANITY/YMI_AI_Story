import {
  ADMIN_ORDER_VIEW_OPTIONS,
  READONLY_ADMIN_ORDER_VIEWS,
  type AdminOrderProductionProgress,
  type AdminOrderView,
} from '@/lib/admin-orders'

import { digitalOrderStage } from '@/lib/order-progress'

export const ORDER_STATUS_OPTIONS = [
  ['paid', 'Order Confirmed'],
  ['preview_ready', 'Preview Ready'],
  ['pdf_ready', 'PDF Ready'],
  ['production', 'Printing'],
  ['shipped', 'Shipped'],
  ['delivered', 'Delivered'],
] as const

export const ORDER_GROUP_OPTIONS = ADMIN_ORDER_VIEW_OPTIONS

export type OrderGroup = AdminOrderView

export const READONLY_GROUPS = READONLY_ADMIN_ORDER_VIEWS

export type UpgradeRefund = { refund_ref: string; amount_minor: number; print_hold: boolean }

export type OrderBook = {
  upgrade?: import('@/lib/order-upgrade-payment').PaidUpgrade & { reference:string; stage?:string; refund?: UpgradeRefund | null }
  personalisation?: import('@/lib/personalized-book-title').PersonalisationLabel | null
  itemId: string
  title: string
  edition: 'digital' | 'softcover' | 'basic' | 'supreme' | null
  quantity: number
  cover: string | null
  replyDueAt?: number | null
  needsLineCheck: boolean
  finalJobId: string | null
  physical: boolean
}

export type OrderRow = {
  originalPaymentRef?:string | null
  order_id: string
  display_id: string | null
  book_progress?: string | null
  book_progress_manual?: boolean
  order_status: string | null
  payment_id: string | null
  customer_id: string | null
  email: string | null
  customer_display_name: string | null
  customer_account_email: string | null
  created_at: string
  checkout_currency: string | null
  shipping_method: string | null
  shipping_zone_code: string | null
  tracking_number: string | null
  tracking_carrier: string | null
  tracking_url: string | null
  logistics_note: string | null
  shipped_at: string | null
  delivered_at: string | null
  logistics_updated_at: string | null
  production_progress: AdminOrderProductionProgress
  books?: OrderBook[]
  shipping_address?: import('@/lib/shipping-address').ShippingAddress
}

export type OrderDraft = {
  orderStatus: string
  trackingNumber: string
  trackingCarrier: string
  trackingUrl: string
  logisticsNote: string
}

export function isPdfOnlyOrder(order: OrderRow) {
  return Boolean(order.books?.length && order.books.every(book => book.edition === 'digital'))
}

export function displayedOrderStatus(order: OrderRow) {
  if (isPdfOnlyOrder(order)) {
    const counts = order.production_progress
    const stage = digitalOrderStage(order.order_status, order.book_progress,
      counts.pdfTotalCount > 0 && counts.pdfReleasedCount === counts.pdfTotalCount)
    if (stage) return stage === 'confirmed' ? 'paid' : stage
  }
  if (order.order_status === 'paid' && (order.book_progress === 'preview_ready' || order.book_progress === 'pdf_ready')) {
    return order.book_progress
  }
  return order.order_status || 'paid'
}

export function createOrderDraft(order: OrderRow): OrderDraft {
  return {
    orderStatus: displayedOrderStatus(order),
    trackingNumber: order.tracking_number || '',
    trackingCarrier: order.tracking_carrier || '',
    trackingUrl: order.tracking_url || '',
    logisticsNote: order.logistics_note || '',
  }
}

export function areOrderDraftsEqual(left: OrderDraft, right: OrderDraft) {
  return (
    left.orderStatus === right.orderStatus &&
    left.trackingNumber === right.trackingNumber &&
    left.trackingCarrier === right.trackingCarrier &&
    left.trackingUrl === right.trackingUrl &&
    left.logisticsNote === right.logisticsNote
  )
}

export function isOrderRow(value: unknown): value is OrderRow {
  if (!value || typeof value !== 'object') return false
  const order = value as Partial<OrderRow>
  return (
    typeof order.order_id === 'string' &&
    typeof order.created_at === 'string' &&
    (typeof order.order_status === 'string' || order.order_status === null)
  )
}
