import 'server-only'
import { priceUpgrade, readUpgradeSnapshot, upgradePaymentPending, UpgradeConflict, type Purchase } from './book-upgrade-checkout'
import { upgradeLink } from './book-upgrade-link'
import { createGeneratedPreviewCoverMap, getGeneratedPreviewCover } from './order-covers'
import { isStandardPhysicalBook, resolveFinalJobDisplayTitle, standardStoryTitle } from './personalized-book-title'
import { supabaseAdmin } from './supabaseAdmin'

type OrderLine = {
  cart_item_id: string
  package_type?: string | null
  pdf_published?: boolean
  print_released?: boolean
}

// Only called on the existing, authorized, single-order detail read.
export async function orderUpgradeEntries(order: {
  order_id: string; customer_id: string | null; items: OrderLine[]; created_at: string
}) {
  const launch = Date.parse(process.env.BOOK_UPGRADE_LAUNCH_AT ?? '')
  if (!(launch <= Date.now() && Date.parse(order.created_at) >= launch)) return {}
  const customerId = order.customer_id
  if (!customerId) return {}
  const lines = order.items.filter(item => item.package_type === 'basic' && item.pdf_published && !item.print_released)
  const entries = await Promise.all(lines.map(async item => {
    const purchase = { orderId: order.order_id, itemId: item.cart_item_id, customerId, launch: new Date(launch).toISOString() }
    try {
      const snapshot = await readUpgradeSnapshot(purchase)
      const href = upgradeLink({ ...purchase, source: snapshot.source, revision: snapshot.revision })
      return [item.cart_item_id, { href, deliveredAt: snapshot.deliveredAt, resume: !!snapshot.active }] as const
    } catch (error) {
      if (!(error instanceof UpgradeConflict)) console.error('Upgrade offer unavailable for order item')
      return null
    }
  }))
  return Object.fromEntries(entries.filter(entry => entry !== null))
}

export async function reviewUpgrade(purchase: Purchase & { proof: NonNullable<Purchase['proof']> }) {
  let state
  try {
    const snapshot = await readUpgradeSnapshot(purchase)
    if (snapshot.active && await upgradePaymentPending(snapshot.active)) return { status: 'pending' }
    state = { status: 'available', quote: priceUpgrade(snapshot), deliveredAt: snapshot.deliveredAt }
  } catch (error) {
    if (!(error instanceof UpgradeConflict) || error.message !== 'upgrade_unavailable') throw error
    const { data, error: readError } = await supabaseAdmin.from('book_upgrades')
      .select('amount_minor,currency,quantity,unit_hkd_minor,paid_at,upgrade_id,checkout_session_id')
      .eq('cart_item_id', purchase.itemId).eq('source_final_id', purchase.proof.source)
      .eq('source_revision', purchase.proof.revision).eq('target_package', 'supreme')
      .is('expired_at', null).maybeSingle()
    if (readError) throw readError
    if (!data) return { status: 'unavailable' }
    if (!data.paid_at) {
      const pending = await upgradePaymentPending({
        id: data.upgrade_id, session: data.checkout_session_id, currency: data.currency, amount: data.amount_minor,
      })
      return { status: pending ? 'pending' : 'unavailable' }
    }
    // A settled proof can be revisited long after delivery. Never re-sign private artwork here.
    return { status: 'paid', quote: { totalMinor: data.amount_minor, currency: data.currency,
      quantity: data.quantity, unitHkdMinor: data.unit_hkd_minor } }
  }

  const { data: item, error } = await supabaseAdmin.from('cart_items')
    .select('creations:creations(template_id,customize_snapshot,preview_job_id,templates:templates(name))')
    .eq('order_id', purchase.orderId).eq('cart_item_id', purchase.itemId)
    .eq('customer_id', purchase.customerId).maybeSingle()
  if (error || !item) throw new Error('Cannot identify upgrade book')
  const creation = Array.isArray(item.creations) ? item.creations[0] : item.creations
  const original = isStandardPhysicalBook('basic', creation)
  const title = original ? standardStoryTitle(creation) : resolveFinalJobDisplayTitle(item)
  const id = creation?.preview_job_id
  const cover = id ? getGeneratedPreviewCover(await createGeneratedPreviewCoverMap([id]), id).url : null
  return { ...state, title, original, cover }
}
