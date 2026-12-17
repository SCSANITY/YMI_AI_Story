import 'server-only'
import {createHash} from 'node:crypto'
import {supabaseAdmin} from '@/lib/supabaseAdmin'
import {getStripeServer, isStripeEnabled} from '@/lib/stripe'
import type {PurchasePackageType} from '@/lib/purchase-configuration'
import type {BookPackagePrice} from '@/types'

type Change = {
  ownerType: 'anon' | 'customer'
  ownerId: string
  creationId: string
  previewId: string
  itemId: string | null
  hasMultipleCartLines: boolean
  expected: PurchasePackageType
  price: BookPackagePrice
  confirmation?: string
}

export async function switchCartFormat(change: Change) {
  const {price} = change
  const fail = (code: string, error: string, status = 409, confirmation?: string) =>
    Response.json({code, error, confirmation}, {status, headers: {'Cache-Control': 'private, no-store'}})
  const conflict = () => fail('cart_format_conflict', 'This book changed. Refresh your cart and choose the format again.')
  const locked = () => fail('cart_format_locked', 'We couldn’t confirm that payment is closed. Your book format is unchanged. Check your order before trying again.')
  const save = async (expired: string | null) => {
    const {data,error} = await supabaseAdmin.rpc('switch_cart_book_format', {
      p_owner_type: change.ownerType, p_owner_id: change.ownerId,
      p_creation_id: change.creationId, p_preview_id: change.previewId, p_item_id: change.itemId,
      p_expected: change.expected, p_format: price.packageType, p_price_version: price.version,
      p_price: price.effectivePriceUsd, p_expired_session: expired,
    })
    if (error) throw new Error('Format update unavailable')
    return data
  }
  try {
    let result = await save(null)
    if (result?.state === 'session') {
      const {orderId,sessionId} = result
      if (!orderId || !sessionId || !isStripeEnabled()) return locked()
      // Bind consent to this exact session, line and quoted choice. A retry can never expire a replacement.
      const challenge = createHash('sha256').update(JSON.stringify([
        sessionId, orderId, change.creationId, change.expected, price.packageType, price.version,
      ])).digest('hex')
      if (change.confirmation !== challenge) {
        return fail('cart_format_confirmation', 'Close the old payment link before changing this format.', 409, challenge)
      }
      const sessions = getStripeServer().checkout.sessions
      const session = await sessions.retrieve(sessionId)
      if (session.id !== sessionId || session.metadata?.order_id !== orderId ||
          session.status === 'complete' || session.payment_status !== 'unpaid') return locked()
      const closed = session.status === 'open' ? await sessions.expire(sessionId) : session
      if (closed.id !== sessionId || closed.status !== 'expired' || closed.payment_status !== 'unpaid') return locked()
      result = await save(sessionId)
    }
    // The RPC also protects shared creations and ineligible orders. Only
    // the provider session checks above can identify a payment problem.
    if (result?.state === 'locked') {
      return change.hasMultipleCartLines
        ? fail('cart_format_shared', 'This book is linked to more than one item. Please contact us to change its format.')
        : fail('cart_format_locked', 'This book’s format can’t be changed right now. Please review your cart or contact us for help.')
    }
    if (result?.state !== 'saved' || !result.cartItemId) return conflict()
    return Response.json({
      ok: true, cartItemId: result.cartItemId, packageType: price.packageType,
      priceAtPurchase: price.effectivePriceUsd, packagePriceVersion: price.version,
    }, {headers: {'Cache-Control': 'private, no-store'}})
  } catch {
    return fail('cart_format_unavailable', 'Couldn’t confirm this change. Refresh your cart to check the latest format.', 503)
  }
}
