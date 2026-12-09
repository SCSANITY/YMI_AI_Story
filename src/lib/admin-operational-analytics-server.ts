import 'server-only'
import { createHash } from 'node:crypto'
import { supabaseAdmin as db } from '@/lib/supabaseAdmin'
import { frozenText, isJobPreviewImage } from './admin-production-materials'
import { createSignedStorageUrlMap } from './storage-signing'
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
  'job_id,created_at,status,owner_type,customer_id,anon_session_id,template_id,templates!jobs_template_id_fkey(name),output_assets'
const orderSelect =
  'order_id,display_id,order_status,created_at,paid_at,payment_id,customer_id,checkout_currency,discount_amount_usd,shipping_amount_usd,shipping_discount_amount_usd,shipping_rate_snapshot,customers!customer_id(auth_user_id),payments!checkouts_payment_id_fkey(amount,currency),cart_items!orders_checkout_id_fkey(quantity,price_at_purchase)'

type Preview = {
  child_name?: string | null
  child_age?: string | null
  story_language?: string | null
  face_source_path?: unknown
  customer_id: string | null
  anon_session_id: string | null
  job_id: string
  created_at: string
  status: string
  owner_type: string
  template_id: string
  templates: { name: string } | null
  output_assets: {
    bucket?: string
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
function previewDisplay(row: Preview) {
  const assets = row.output_assets
  if (
    assets?.schema_version !== 3 ||
    assets.asset_layout !== 'single-page' ||
    !Array.isArray(assets.pages)
  )
    return null
  try {
    const targets = selectPreviewSignTargets({
      pages: assets.pages,
      pagesParam: null,
      limitParam: null,
      sizeParam: 'small',
    })
    // Resolve customer-facing order on the server. Never return this path-bearing object.
    const contract = buildSignedPreviewResponse({
      targets,
      signedUrls: targets.map((t) => t.storagePath),
    })
    return resolvePreviewDisplayAssets(parseSignedPreviewAssets(contract))
  } catch {
    return null
  }
}

function previewStatus(
  row: Preview,
  display: ReturnType<typeof previewDisplay>,
) {
  if (row.status === 'failed') return 'Failed'
  if (row.status.startsWith('cancel')) return 'Cancelled'
  if (row.status !== 'done') return 'In progress'
  return display && isPreviewDisplayComplete(display) ? 'Ready' : 'Incomplete'
}

function previewMedia(row: Preview) {
  const display = previewDisplay(row)
  const safe = (
    leaf: { pageIndex?: number; url: string } | null | undefined,
  ) =>
    leaf?.pageIndex !== undefined &&
    (row.output_assets?.bucket ?? 'raw-private') === 'raw-private' &&
    isJobPreviewImage(row.job_id, row.created_at, leaf.pageIndex, leaf.url)
      ? leaf.url
      : undefined
  const book = display?.presentation
  return {
    status: previewStatus(row, display),
    cover: safe(book?.cover),
    spreads: (book?.spreads ?? []).map(({ left, right, displayIndex }) => ({
      label:
        left?.pageNumber && right?.pageNumber
          ? 'Pages ' + left.pageNumber + '\u2013' + right.pageNumber
          : 'Spread ' + displayIndex,
      left: safe(left),
      right: safe(right),
    })),
  }
}

function signImages(paths: (string | undefined)[]) {
  const unique = new Set(paths.filter((path): path is string => !!path))
  return createSignedStorageUrlMap(
    [...unique].map((path) => ({
      bucket: 'raw-private',
      key: path,
      path,
      expiresIn: 600,
    })),
  )
}

async function previewRows(rows: Preview[]) {
  const media = rows.map(previewMedia)
  const urls = await signImages(media.map((item) => item.cover))
  return rows.map((row, i) =>
    previewRow(row, media[i].status, urls.get(media[i].cover ?? '')),
  )
}

async function ownedPhoto(row: Preview) {
  const frozen = row.face_source_path
  if (
    typeof frozen !== 'string' ||
    !frozen.startsWith('raw-private/user-assets/')
  )
    return
  const path = frozen.slice('raw-private/'.length)
  if (
    /[%?#\\]/.test(path) ||
    path.split('/').some((part) => !part || part === '..' || part === '.')
  )
    return
  const customer = row.owner_type === 'customer'
  const owner = customer ? row.customer_id : row.anon_session_id
  if (!owner || (!customer && row.owner_type !== 'anon')) return
  const { data, error } = await db
    .from('user_assets')
    .select('asset_id')
    .eq('storage_path', path)
    .eq('asset_type', 'face_image')
    .eq('owner_type', row.owner_type)
    .eq(customer ? 'customer_id' : 'anon_session_id', owner)
    .maybeSingle()
  return !error && data ? path : undefined
}

async function previewDetail(row: Preview) {
  const media = previewMedia(row)
  const photo = await ownedPhoto(row).catch(() => undefined)
  const urls = await signImages([
    photo,
    media.cover,
    ...media.spreads.flatMap((s) => [s.left, s.right]),
  ])
  return {
    row: previewRow(row, media.status, urls.get(media.cover ?? '')),
    personalisation: {
      ...frozenText({
        text_overrides: {
          child_name: row.child_name,
          child_age: row.child_age,
        },
      }),
      language: row.story_language?.trim() || null,
    },
    media: {
      photo: urls.get(photo ?? ''),
      spreads: media.spreads.map((s) => ({
        label: s.label,
        left: urls.get(s.left ?? ''),
        right: urls.get(s.right ?? ''),
      })),
    },
  }
}
export async function previewHistory(ids: string[]) {
  if (!ids.length) return []
  const { data, error } = await db
    .from('jobs')
    .select(previewSelect)
    .eq('job_type', 'preview')
    .in('job_id', ids)
  if (error) throw new Error('Preview history unavailable')
  const rows = await previewRows(data as unknown as Preview[])
  return rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
}
function identityKey(label: string, id: string | null) {
  return id
    ? createHash('sha256')
        .update(label + '/' + id)
        .digest('hex')
        .toUpperCase()
    : undefined
}
function identity(label: string, id: string | null) {
  return id ? label + ' · ' + identityKey(label, id)?.slice(0, 8) : label
}
function previewRow(row: Preview, status: string, image?: string): ActivityRow {
  return {
    id: row.job_id,
    kind: 'preview',
    title: row.templates?.name || row.template_id,
    image,
    identityKey:
      row.owner_type === 'customer'
        ? identityKey('Customer', row.customer_id)
        : identityKey('Guest', row.anon_session_id),
    identity:
      row.owner_type === 'customer'
        ? identity('Customer', row.customer_id)
        : identity('Guest', row.anon_session_id),
    status,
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
      ? await previewRows(rows as unknown as Preview[])
      : (rows as unknown as Order[]).map(orderRow),
    more: (data?.length || 0) > size,
  }
}

export type StoryPreview = {
  job_id: string
  template_id: string
  templates: { name: string; cover_image_path: string | null } | null
}

async function eventBins(
  metric: Metric,
  period: Period,
  start: Date,
  until: string,
  cohort: StoryPreview[],
) {
  const field = metric === 'paid' ? 'paid_at' : 'created_at'
  const result = Array<number>(period === 1 ? 8 : period).fill(0)
  // Read bounded pages in deterministic order, never cap a total silently.
  for (let offset = 0; ; offset += 500) {
    const query =
      metric === 'preview'
        ? db
            .from('jobs')
            .select(
              'at:created_at,job_id,template_id,templates!jobs_template_id_fkey(name,cover_image_path)',
            )
            .eq('job_type', 'preview')
        : db.from('orders').select('at:' + field)
    const { data, error } = await query
      .gte(field, start.toISOString())
      .lte(field, until)
      .order(field)
      .order(metric === 'preview' ? 'job_id' : 'order_id')
      .range(offset, offset + 499)
    if (error) throw new Error('Activity totals unavailable')
    if (metric === 'preview')
      cohort.push(...(data as unknown as StoryPreview[]))
    const times = (data || []) as unknown as { at: string }[]
    for (const row of times)
      result[
        Math.floor((Date.parse(row.at) - start.getTime()) / bucketSize(period))
      ]++
    if (times.length < 500) return result
  }
}
export async function loadOverview(
  period: Period,
): Promise<{ overview: Overview; cohort: StoryPreview[] }> {
  const cohort: StoryPreview[] = []
  const now = new Date()
  const start = reportingStart(period, now)
  const until = now.toISOString()
  const [series, previews, orders] = await Promise.all([
    Promise.all(
      metricKeys.map((metric) =>
        eventBins(metric, period, start, until, cohort),
      ),
    ),
    listActivity('preview', start.toISOString(), until, 0, 5),
    listActivity('order', start.toISOString(), until, 0, 5),
  ])
  return {
    cohort,
    overview: {
      period,
      start: start.toISOString(),
      until,
      series,
      previews: previews.rows,
      orders: orders.rows,
    },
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
      related: await previewRows(related.data as unknown as Preview[]),
      cart: false,
    }
  }
  const [preview, sources, active] = await Promise.all([
    db
      .from('jobs')
      .select(
        previewSelect +
          ',story_language,child_name:input_snapshot->text_overrides->>child_name' +
          ',child_age:input_snapshot->text_overrides->>child_age,face_source_path:input_snapshot->>face_source_path',
      )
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
  const images = previewDetail(preview.data as unknown as Preview)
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
    ...(await images),
    related: rows.filter((o) => linked.has(o.order_id)).map(orderRow),
    cart,
  }
}
