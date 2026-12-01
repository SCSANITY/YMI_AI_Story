import {
  checkoutOwnerErrorResponse,
  requireCheckoutOrderAccess,
  resolveCheckoutOwner,
} from '@/lib/checkout-owner'
import { GiftCheckoutError } from '@/lib/christmas-gift-quote-server'
import { giftCheckoutMode } from '@/lib/christmas-gift-mode'
import { startGiftSession } from '@/lib/christmas-gift-session'
import { fromMinorUnit } from '@/lib/locale-pricing'
import { noStoreJson } from '@/lib/http-response'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { isUuid } from '@/lib/validators'

async function resume(request: Request, startPayment: boolean) {
  if (!giftCheckoutMode()) return noStoreJson({ error: 'unavailable' }, { status: 404 })
  const url = new URL(request.url)
  if (startPayment && request.headers.get('origin') !== url.origin)
    return noStoreJson({ error: 'invalid_origin' }, { status: 403 })
  const id = url.searchParams.get('order')
  if (!isUuid(id)) return noStoreJson({ error: 'invalid_order' }, { status: 400 })
  try {
    const owner = await resolveCheckoutOwner(request, { createAnonIfMissing: false })
    if (!owner) return noStoreJson({ error: 'missing_owner' }, { status: 401 })
    const order = await requireCheckoutOrderAccess(id, owner, { requireUnpaid: true })
    const purchase = await supabaseAdmin
      .from('book_song_purchases')
      .select('quote,creations:creations(template_id)')
      .eq('order_id', order.order_id)
      .maybeSingle()
    if (purchase.error) throw new Error('Gift lookup failed')
    if (!purchase.data) return noStoreJson({ error: 'gift_not_found' }, { status: 404 })
    if (startPayment)
      return noStoreJson(await startGiftSession(id, owner.ownerType === 'anon', url.origin))
    const q = purchase.data.quote
    const creation = Array.isArray(purchase.data.creations)
      ? purchase.data.creations[0]
      : purchase.data.creations
    return noStoreJson({
      reference: order.display_id || id,
      story: creation?.template_id,
      edition: q.shippingMode === 'digital' ? 'PDF' : 'Softcover',
      quantity: q.quantity,
      currency: q.currency,
      subtotal: fromMinorUnit(q.subtotal, q.currency),
      shipping: fromMinorUnit(q.shippingDueNow, q.currency),
      discount: q.voucher === 'gift-order-usd-one' ? fromMinorUnit(q.subtotal + q.shippingDueNow - q.total, q.currency) : 0,
      collect: q.shippingMode === 'collect',
      total: fromMinorUnit(q.total, q.currency),
    })
  } catch (e) {
    return (
      checkoutOwnerErrorResponse(e) ??
      noStoreJson(
        { error: 'checkout_unavailable' },
        { status: e instanceof GiftCheckoutError ? e.status : 503 },
      )
    )
  }
}
export async function GET(request: Request) {
  return resume(request, false)
}
export async function POST(request: Request) {
  return resume(request, true)
}
