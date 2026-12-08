import 'server-only'
import { createHash } from 'node:crypto'
import { supabaseAdmin as db } from '@/lib/supabaseAdmin'
import { templateStorageUrl } from '@/lib/book-catalog'
import {
  getOrderDisplayCurrency,
  getOrderDisplayTotal,
} from '@/lib/order-display'
import { readGiftOrderAmounts } from '@/lib/christmas-gift-pricing'
import {
  buildSignedPreviewResponse,
  parseSignedPreviewAssets,
  selectPreviewSignTargets,
  type StoredPreviewPage,
} from '@/lib/preview-page-contract'
import {
  isPreviewDisplayComplete,
  resolvePreviewDisplayAssets,
} from '@/lib/preview-book-presentation'
import { filterActiveCartItems } from '@/lib/cart-lifecycle'
import {
  bucketSize,
  metricKeys,
  reportingStart,
  type ActivityRow,
  type Metric,
  type Overview,
  type Period,
  type RecordKind,
} from './admin-operational-analytics'

const previewSelect =
  'job_id,created_at,status,owner_type,customer_id,anon_session_id,template_id,templates!jobs_template_id_fkey(name,cover_image_path),output_assets'
const orderSelect =
  'order_id,display_id,order_status,created_at,paid_at,payment_id,customer_id,checkout_currency,discount_amount_usd,shipping_amount_usd,shipping_discount_amount_usd,shipping_rate_snapshot,customers!customer_id(auth_user_id),payments!checkouts_payment_id_fkey(amount,currency),cart_items!orders_checkout_id_fkey(quantity,price_at_purchase)'

type Preview = {
  customer_id: string | null
  anon_session_id: string | null
  job_id: string
  created_at: string
  status: string
  owner_type: string
  template_id: string
  templates: { name: string; cover_image_path: string | null } | null
  output_assets: {
    schema_version?: number
    asset_layout?: string
    pages?: StoredPreviewPage[]
  } | null
}
type Order = {
  customer_id: string | null
  order_id: string
  display_id: string
  order_status: string
  created_at: string
  paid_at: string | null
  payment_id: string | null
  checkout_currency: string
  shipping_rate_snapshot: unknown
  customers: { auth_user_id: string | null } | null
  payments: { amount: number; currency: string } | null
  discount_amount_usd: number
  shipping_amount_usd: number
  shipping_discount_amount_usd: number
  cart_items: { quantity: number; price_at_purchase: number }[]
}
function previewStatus(row: Preview) {
  if (row.status === 'failed') return 'Failed'
  if (row.status.startsWith('cancel')) return 'Cancelled'
  const assets = row.output_assets
  if (
    row.status === 'done' &&
    assets?.schema_version === 3 &&
    assets.asset_layout === 'single-page' &&
    Array.isArray(assets.pages)
  ) {
    try {
      const targets = selectPreviewSignTargets({
        pages: assets.pages,
        pagesParam: null,
        limitParam: null,
        sizeParam: 'small',
      })
      // Resolve the same stored-page topology as Preview. This never fetches or signs private images.
      const contract = buildSignedPreviewResponse({
        targets,
        signedUrls: targets.map((t) => t.storagePath),
      })
      if (
        isPreviewDisplayComplete(
          resolvePreviewDisplayAssets(parseSignedPreviewAssets(contract)),
        )
      )
        return 'Ready'
    } catch {
      return 'Incomplete'
    }
  }
  return row.status === 'done' ? 'Incomplete' : 'In progress'
}
function identity(label: 'Customer' | 'Guest', id: string | null) {
  return id
    ? label +
        ' · ' +
        createHash('sha256')
          .update(label + '/' + id)
          .digest('hex')
          .slice(0, 8)
          .toUpperCase()
    : label
}
function previewRow(row: Preview): ActivityRow {
  return {
    id: row.job_id,
    kind: 'preview',
    title: row.templates?.name || row.template_id,
    image: templateStorageUrl(row.templates?.cover_image_path),
    identity:
      row.owner_type === 'customer'
        ? identity('Customer', row.customer_id)
        : identity('Guest', row.anon_session_id),
    status: previewStatus(row),
    created: row.created_at,
  }
}
function orderRow(row: Order): ActivityRow {
  const lines = row.cart_items || []
  const payment = row.payments
  const currency = getOrderDisplayCurrency(
    row.checkout_currency,
    payment?.currency,
  )
  const gift =
    lines.length === 1
      ? readGiftOrderAmounts(
          row.shipping_rate_snapshot,
          currency,
          lines[0].quantity,
        )
      : null
  const total =
    !payment && gift
      ? gift.total
      : getOrderDisplayTotal({
          checkoutCurrency: currency,
          paymentAmount: payment?.amount,
          paymentCurrency: payment?.currency,
          baseUsdTotal: lines.reduce(
            (sum, line) => sum + line.quantity * line.price_at_purchase,
            0,
          ),
          discountUsd: row.discount_amount_usd,
          shippingUsd: row.shipping_amount_usd,
          shippingDiscountUsd: row.shipping_discount_amount_usd,
        })
  const status =
    row.order_status === 'refunded'
      ? 'Refunded'
      : row.order_status === 'cancelled'
        ? 'Cancelled'
        : row.paid_at || row.payment_id
          ? 'Paid'
          : 'Unpaid'
  return {
    id: row.order_id,
    kind: 'order',
    title: '#' + (row.display_id || row.order_id),
    created: row.created_at,
    paid: row.paid_at,
    identity: row.customers?.auth_user_id
      ? identity('Customer', row.customer_id)
      : 'Guest',
    status,
    amount: new Intl.NumberFormat('en-HK', {
      style: 'currency',
      currency,
      currencyDisplay: 'code',
    }).format(total),
  }
}
export async function listActivity(
  metric: Metric,
  start: string,
  until: string,
  offset: number,
  size: number,
) {
  const previews = metric === 'preview'
  const field = metric === 'paid' ? 'paid_at' : 'created_at'
  const query = previews
    ? db.from('jobs').select(previewSelect).eq('job_type', 'preview')
    : db.from('orders').select(orderSelect)
  const { data, error } = await query
    .gte(field, start)
    .lte(field, until)
    .order(field, { ascending: false })
    .order(previews ? 'job_id' : 'order_id', { ascending: false })
    .range(offset, offset + size)
  if (error) throw new Error('Activity records unavailable')
  const rows = (data || []).slice(0, size)
  return {
    rows: previews
      ? (rows as unknown as Preview[]).map(previewRow)
      : (rows as unknown as Order[]).map(orderRow),
    more: (data?.length || 0) > size,
  }
}

async function eventBins(
  metric: Metric,
  period: Period,
  start: Date,
  until: string,
) {
  const field = metric === 'paid' ? 'paid_at' : 'created_at'
  const result = Array<number>(period === 1 ? 8 : period).fill(0)
  // Only timestamps cross this boundary. Read bounded pages in deterministic order, never cap a total silently.
  for (let offset = 0; ; offset += 500) {
    const query =
      metric === 'preview'
        ? db.from('jobs').select('at:created_at').eq('job_type', 'preview')
        : db.from('orders').select('at:' + field)
    const { data, error } = await query
      .gte(field, start.toISOString())
      .lte(field, until)
      .order(field)
      .order(metric === 'preview' ? 'job_id' : 'order_id')
      .range(offset, offset + 499)
    if (error) throw new Error('Activity totals unavailable')
    const times = (data || []) as unknown as { at: string }[]
    for (const row of times)
      result[
        Math.floor((Date.parse(row.at) - start.getTime()) / bucketSize(period))
      ]++
    if (times.length < 500) return result
  }
}
export async function loadOverview(period: Period): Promise<Overview> {
  const now = new Date()
  const start = reportingStart(period, now)
  const until = now.toISOString()
  const [series, previews, orders] = await Promise.all([
    Promise.all(
      metricKeys.map((metric) => eventBins(metric, period, start, until)),
    ),
    listActivity('preview', start.toISOString(), until, 0, 5),
    listActivity('order', start.toISOString(), until, 0, 5),
  ])
  return {
    period,
    start: start.toISOString(),
    until,
    series,
    previews: previews.rows,
    orders: orders.rows,
  }
}
export async function activityDetail(kind: RecordKind, id: string) {
  if (kind === 'order') {
    const [order, sources] = await Promise.all([
      db.from('orders').select(orderSelect).eq('order_id', id).single(),
      db
        .from('final_preview_purchase_sources')
        .select('preview_job_id,cart_items!inner(order_id)')
        .eq('cart_items.order_id', id),
    ])
    if (order.error || sources.error) throw new Error('Order unavailable')
    const ids = [
      ...new Set(sources.data.map((source) => source.preview_job_id)),
    ]
    const related = ids.length
      ? await db
          .from('jobs')
          .select(previewSelect)
          .eq('job_type', 'preview')
          .in('job_id', ids)
      : { data: [], error: null }
    if (related.error) throw new Error('Related previews unavailable')
    return {
      row: orderRow(order.data as unknown as Order),
      related: (related.data as unknown as Preview[]).map(previewRow),
      cart: false,
    }
  }
  const [preview, sources, active] = await Promise.all([
    db
      .from('jobs')
      .select(previewSelect)
      .eq('job_type', 'preview')
      .eq('job_id', id)
      .single(),
    db
      .from('final_preview_purchase_sources')
      .select('cart_items!inner(order_id,status)')
      .eq('preview_job_id', id),
    db
      .from('cart_items')
      .select(
        'status,order_id,creations!inner(preview_job_id,customize_snapshot->>edition),final_preview_purchase_sources(preview_job_id)',
      )
      .eq('creations.preview_job_id', id)
      .in('status', ['cart', 'ordered']),
  ])
  if (preview.error || sources.error || active.error)
    throw new Error('Preview unavailable')
  const frozen = sources.data as unknown as {
    cart_items: { order_id: string | null; status: string }
  }[]
  const current = (
    active.data as unknown as {
      status: string
      order_id: string | null
      creations: { edition: string }
      final_preview_purchase_sources: { preview_job_id: string } | null
    }[]
  ).filter(
    (item) =>
      !item.final_preview_purchase_sources ||
      item.final_preview_purchase_sources.preview_job_id === id,
  )
  const linked = new Set(
    frozen.map((s) => s.cart_items.order_id).filter((v): v is string => !!v),
  )
  const ids = [
    ...new Set([
      ...linked,
      ...current.flatMap((c) => (c.order_id ? [c.order_id] : [])),
    ]),
  ]
  const orders = ids.length
    ? await db
        .from('orders')
        .select(orderSelect)
        .in('order_id', ids)
        .order('created_at', { ascending: false })
    : { data: [], error: null }
  if (orders.error) throw new Error('Related orders unavailable')
  const rows = orders.data as unknown as Order[]
  const cart =
    filterActiveCartItems(
      current.map((c) => ({
        ...c,
        creations: { customize_snapshot: { edition: c.creations.edition } },
      })),
      rows,
    ).length > 0
  return {
    row: previewRow(preview.data as unknown as Preview),
    related: rows.filter((o) => linked.has(o.order_id)).map(orderRow),
    cart,
  }
}
