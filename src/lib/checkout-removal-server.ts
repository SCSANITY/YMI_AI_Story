import 'server-only'
import { createHash } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { getStripeServer, isStripeEnabled } from '@/lib/stripe'
import { checkoutOwnerErrorResponse, requireCheckoutOrderAccess, type CheckoutOwner } from '@/lib/checkout-owner'

type Removal = {
  owner: CheckoutOwner
  orderId: string | null
  itemIds: string[]
  action: 'return' | 'remove'
  confirmation?: string
}

export async function removeCheckoutItems({ owner, orderId, itemIds, action, confirmation }: Removal) {
  const headers = { 'Cache-Control': 'private, no-store' }
  const fail = (error: string, status = 409) => Response.json({ error }, { status, headers })
  const locked = () => fail('We couldn’t confirm the payment status. Check your order before trying again.')
  const conflict = () => fail('This order changed. Refresh your cart and try again.')
  if (!itemIds.length || itemIds.some(id => typeof id !== 'string' || !id) ||
      new Set(itemIds).size !== itemIds.length) return fail('Invalid cart items', 400)
  try {
    const bound = orderId
      ? (await requireCheckoutOrderAccess(orderId, owner, { requireUnpaid: true })).order_id
      : null
    if (orderId && !bound) return conflict()
    const ownerId = owner.ownerType === 'customer' ? owner.customerId : owner.anonSessionId
    const save = async (expired: string | null) => {
      const { data, error } = await supabaseAdmin.rpc('remove_checkout_items', {
        p_owner_type: owner.ownerType, p_owner_id: ownerId, p_order_id: bound,
        p_item_ids: itemIds, p_action: action, p_expired_session: expired,
      })
      if (error?.code === 'PT409') return { state: 'conflict' }
      if (error) throw new Error('Removal unavailable')
      return data
    }

    let result = await save(null)
    if (result?.state === 'session') {
      const { sessionId } = result
      if (!bound || result.orderId !== bound || !sessionId || !isStripeEnabled()) return locked()
      const sessions = getStripeServer().checkout.sessions
      const session = await sessions.retrieve(sessionId)
      if (session.id !== sessionId || session.metadata?.order_id !== bound ||
          session.payment_status !== 'unpaid') return locked()
      if (session.status === 'open') {
        // Consent is scoped to this shopper, action, selection and exact provider link.
        const challenge = createHash('sha256').update(JSON.stringify([
          owner.ownerType, ownerId, bound, sessionId, action, itemIds,
        ])).digest('hex')
        if (confirmation !== challenge) {
          return Response.json({ code: 'confirm_removal', confirmation: challenge,
            error: 'Close the current payment link before removing this book.' }, { status: 409, headers })
        }
        const closed = await sessions.expire(sessionId)
        if (closed.id !== sessionId || closed.metadata?.order_id !== bound ||
            closed.status !== 'expired' || closed.payment_status !== 'unpaid') return locked()
      } else if (session.status !== 'expired') return locked()
      // Never clear a lock in a separate request. The RPC rechecks the entire binding.
      result = await save(sessionId)
    }
    if (result?.state === 'locked') return locked()
    if (result?.state !== 'saved' || result.count !== itemIds.length) return conflict()
    return Response.json({ ok: true }, { headers })
  } catch (error) {
    return checkoutOwnerErrorResponse(error) ??
      fail('Couldn’t confirm the change. Refresh your cart to check your books before trying again.', 503)
  }
}
