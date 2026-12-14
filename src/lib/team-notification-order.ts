import 'server-only'
import type Stripe from 'stripe'
import { supabaseAdmin as db } from './supabaseAdmin'
import { getStripeServer } from './stripe'
import { loadOrderDiscountSlots } from './discounts'
import { normalizeCheckoutCurrency, toMinorUnit } from './locale-pricing'
import {
  hongKongTime,
  paymentBreakdown,
  receiptTotals,
  type Detail,
  type Money,
  type TeamMessage,
} from './team-notification'
import type { TeamTrigger } from './team-notification-schedule'
import { isUuid } from './validators'
import { isPaidLikeOrderStatus } from './order-status'

const editions: Record<string, string> = {
  basic: 'Hardcover',
  supreme: 'Signature Voice',
  digital: 'PDF',
  softcover: 'Softcover',
}

function currency(raw: string) {
  const code = normalizeCheckoutCurrency(raw)
  if (raw?.toUpperCase() !== code) throw new Error('Unknown payment currency')
  return code
}

type Upgrade = {
  upgrade_id: string
  paid_at: string
  amount_minor: number
  currency: string
  payment_ref: string
  cart_item_id: string
  checkout_session_id: string
}

async function upgradeOrderId(id: string) {
  const { data, error } = await db
    .from('book_upgrades')
    .select('cart_item_id')
    .eq('upgrade_id', id)
    .eq('source_package', 'basic')
    .eq('target_package', 'supreme')
    .not('paid_at', 'is', null)
    .single()
  if (error || !data) throw new Error('Missing upgrade')
  const item = await db.from('cart_items').select('order_id').eq('cart_item_id', data.cart_item_id).single()
  if (item.error || !item.data) throw new Error('Missing purchase line')
  return String(item.data.order_id)
}

async function production(orderId: string, upgrade: Upgrade, jobId: string): Promise<Detail[]> {
  const [final, voice] = await Promise.all([
    db
      .from('final_jobs')
      .select(
        'released_at,proof_draft_open,print_released_at,print_status,proof_revision,prints:final_print_artifacts!final_print_artifacts_final_job_id_fkey(cart_item_id,proof_revision,status)',
      )
      .eq('order_id', orderId)
      .eq('cart_item_id', upgrade.cart_item_id)
      .eq('job_id', jobId)
      .eq('upgrade_id', upgrade.upgrade_id)
      .maybeSingle(),
    db
      .from('order_line_voice')
      .select('voice_asset_id')
      .eq('order_id', orderId)
      .eq('cart_item_id', upgrade.cart_item_id)
      .maybeSingle(),
  ])
  const job = !final.error && final.data
  const printed =
    job &&
    (job.print_released_at ||
      job.print_status === 'released' ||
      job.prints?.some(
        (p: { cart_item_id: string; proof_revision: number; status: string }) =>
          p.cart_item_id === upgrade.cart_item_id &&
          p.proof_revision === job.proof_revision &&
          p.status === 'released',
      ))
  return [
    {
      label: 'Voice PDF',
      value: !job
        ? 'Check production link'
        : job.released_at && !job.proof_draft_open
          ? 'Voice PDF released'
          : 'Preparing Voice PDF',
    },
    {
      label: '錄音',
      value:
        voice.error || !voice.data
          ? 'Check in Admin'
          : voice.data.voice_asset_id
            ? 'Received'
            : 'Awaiting Customer',
    },
    { label: '送印', value: !job ? 'Check in Admin' : printed ? 'Released for print' : 'Not Released' },
  ]
}

function note(slot: Awaited<ReturnType<typeof loadOrderDiscountSlots>>['productDiscount']) {
  return slot ? (slot.code ? '優惠碼 · ' + slot.code : '優惠券 · ' + slot.label) : undefined
}

function first<T>(value: T[] | T) {
  return Array.isArray(value) ? value[0] : value
}

export async function loadTeamOrder(trigger: TeamTrigger, since: number, checkout?: Stripe.Checkout.Session) {
  const orderId = trigger.kind === 'upgrade' ? await upgradeOrderId(trigger.id) : trigger.id
  if (!isUuid(orderId)) throw new Error('Invalid order')
  const { data: o, error } = await db
    .from('orders')
    .select(
      `
    display_id,customer_id,email,order_status,payment_id,checkout_session_id,shipping_method,shipping_rate_snapshot,
    first:shipping_address->>firstName,last:shipping_address->>lastName,country:shipping_address->>country,region:shipping_address->>region,
    discount_amount_usd,shipping_amount_usd,shipping_discount_amount_usd,multi_book_discount_amount_usd,
    applied_product_discount_instrument_id,applied_shipping_discount_instrument_id
  `,
    )
    .eq('order_id', orderId)
    .single()
  if (error || !o) throw new Error('Missing order')
  if (!o.payment_id || !isPaidLikeOrderStatus(o.order_status)) return null

  const [payment, items] = await Promise.all([
    db
      .from('payments')
      .select('amount,currency,created_at,provider_ref')
      .eq('order_id', orderId)
      .eq('payment_id', o.payment_id)
      .eq('status', 'succeeded')
      .eq('provider', 'stripe')
      .single(),
    db
      .from('cart_items')
      .select(
        `
      cart_item_id,package_type,quantity,price_at_purchase,final_job_id,
      creations:creations(templates:templates(name)),
      book_upgrades(upgrade_id,paid_at,amount_minor,currency,payment_ref,cart_item_id,checkout_session_id)
    `,
      )
      .eq('order_id', orderId)
      .eq('status', 'ordered')
      .order('cart_item_id'),
  ])
  const p = payment.data
  const lines = items.data
  if (payment.error || !p || items.error || !lines?.length) throw new Error('Incomplete payment')
  const upgrades: Upgrade[] = lines.flatMap((item) => item.book_upgrades ?? []).filter((u) => u.paid_at)
  const changed = trigger.kind === 'upgrade' ? upgrades.find((u) => u.upgrade_id === trigger.id) : undefined
  if (trigger.kind === 'upgrade' && !changed) throw new Error('Missing paid upgrade')
  const timestamp = changed?.paid_at ?? p.created_at
  if (!(Date.parse(timestamp) >= since && Date.parse(timestamp) <= Date.now() + 60000)) return null

  const code = currency(p.currency)
  const original: Money = { currency: code, minor: toMinorUnit(Number(p.amount), code) }
  const upgradeMoney = (u: Upgrade): Money => ({
    currency: currency(u.currency),
    minor: Number(u.amount_minor),
  })
  const amount = changed ? upgradeMoney(changed) : original
  const sessionId = changed?.checkout_session_id ?? o.checkout_session_id
  if (!sessionId) throw new Error('Missing checkout binding')
  // Background repair has no webhook. Verify the bound Stripe session before it can send.
  const session = checkout ?? (await getStripeServer().checkout.sessions.retrieve(sessionId))
  if (!session.livemode) return null
  const intent =
    typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id
  const bound = changed
    ? session.metadata?.book_upgrade_id === changed.upgrade_id
    : !session.metadata?.book_upgrade_id &&
      (session.metadata?.order_id || session.client_reference_id) === orderId
  if (
    !bound ||
    session.id !== sessionId ||
    session.mode !== 'payment' ||
    session.status !== 'complete' ||
    session.payment_status !== 'paid' ||
    amount.minor <= 0 ||
    session.amount_total !== amount.minor ||
    session.currency?.toUpperCase() !== amount.currency ||
    !intent ||
    intent !== (changed?.payment_ref ?? p.provider_ref)
  ) {
    throw new Error('Unverified team notification')
  }

  const snapshot = o.shipping_rate_snapshot
  const productId = o.applied_product_discount_instrument_id
  const shippingId = o.applied_shipping_discount_instrument_id
  const [slots, customer] = await Promise.all([
    loadOrderDiscountSlots(productId, shippingId).catch(() => null),
    db.from('customers').select('display_name').eq('customer_id', o.customer_id).maybeSingle(),
  ])
  const { rows, prices } = paymentBreakdown({
    original,
    lines: lines.map((item) => ({
      quantity: Number(item.quantity),
      unitUsd: Number(item.price_at_purchase),
    })),
    shipping: Number(o.shipping_amount_usd ?? 0),
    snapshot,
    discounts: {
      product: Number(o.discount_amount_usd ?? 0),
      multi: Number(o.multi_book_discount_amount_usd ?? 0),
      shipping: Number(o.shipping_discount_amount_usd ?? 0),
      productNote: note(slots?.productDiscount ?? null) || (productId ? '優惠資料待核對' : undefined),
      shippingNote: note(slots?.shippingDiscount ?? null) || (shippingId ? '優惠資料待核對' : undefined),
    },
  })
  const line = lines.find((item) => item.cart_item_id === changed?.cart_item_id)
  if (changed && !line) throw new Error('Missing upgraded item')
  const allPaid = changed ? upgrades.filter((u) => Date.parse(u.paid_at) <= Date.parse(changed.paid_at)) : []
  const name = customer.data?.display_name || [o.first, o.last].filter(Boolean).join(' ')
  const place = [snapshot?.countryLabel || o.country, o.region].filter(Boolean).join(' · ')
  const message: TeamMessage = {
    displayId: String(o.display_id || orderId),
    time: hongKongTime(timestamp),
    amount,
    orderUrl: 'https://www.ymistory.com/admin/orders?order=' + encodeURIComponent(orderId),
    books: lines.map((item, i) => {
      const creation = first(item.creations)
      const title = first(creation?.templates)?.name || '故事書'
      const upgraded = changed?.cart_item_id === item.cart_item_id
      return {
        title,
        upgraded,
        quantity: Number(item.quantity),
        price: prices[i],
        edition: allPaid.some((u) => u.cart_item_id === item.cart_item_id)
          ? 'Signature Voice'
          : (editions[item.package_type] ?? 'Book'),
      }
    }),
    production: changed && line ? await production(orderId, changed, line.final_job_id) : undefined,
    payment: [...rows, ...receiptTotals(original, allPaid.map(upgradeMoney), hongKongTime(p.created_at))],
    contact: [
      { label: '顧客姓名', value: name || '未提供' },
      { label: '電郵', value: o.email || '未提供' },
      { label: '收貨地區', value: place || '—' },
      { label: '配送方式', value: snapshot?.methodName || o.shipping_method || '—' },
    ],
  }
  return { orderId, message }
}
