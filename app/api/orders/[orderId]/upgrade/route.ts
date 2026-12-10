import { bookUpgradeCheckout, UpgradeConflict } from '@/lib/book-upgrade-checkout'
import { checkoutOwnerErrorResponse, requireCheckoutOrderAccess, resolveCheckoutOwner } from '@/lib/checkout-owner'
import { verifyUpgradeLink } from '@/lib/book-upgrade-link'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { noStoreJson } from '@/lib/http-response'
import { isUuid } from '@/lib/validators'

export const runtime = 'nodejs'

export async function POST(request: Request, context: { params: Promise<{ orderId: string }> }) {
  const launch = process.env.BOOK_UPGRADE_LAUNCH_AT
  if (!launch || !Number.isFinite(Date.parse(launch)) || Date.parse(launch) > Date.now()) {
    return noStoreJson({ error: 'upgrade_unavailable' }, 404)
  }
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) return noStoreJson({ error: 'forbidden' }, 403)
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return noStoreJson({ error: 'invalid_request' }, 400)
  }
  const body = await request.json().catch(() => null)
  const { orderId } = await context.params
  if (!isUuid(orderId) || !isUuid(body?.itemId) || !['quote','start','cancel','review'].includes(body.action)) {
    return noStoreJson({ error: 'invalid_request' }, 400)
  }
  try {
    const proof = verifyUpgradeLink(orderId, body.itemId, body.grant)
    let customerId: string | null
    if (body.grant !== undefined) {
      if (!proof) return noStoreJson({ error: 'forbidden' }, 403)
      const { data, error } = await supabaseAdmin.from('orders').select('customer_id').eq('order_id', orderId).maybeSingle()
      if (error) throw error
      customerId = data?.customer_id
    } else {
      const owner = await resolveCheckoutOwner(request, { requireCustomer: true })
      if (!owner) return noStoreJson({ error: 'unauthorized' }, 401)
      customerId = (await requireCheckoutOrderAccess(orderId, owner)).customer_id
    }
    if (!customerId) return noStoreJson({ error: 'upgrade_unavailable' }, 409)
    const purchase = {
      orderId, itemId: body.itemId, customerId, proof: proof ?? undefined, launch: new Date(launch).toISOString(),
    }
    if (body.action === 'review') {
      if (!proof) return noStoreJson({ error: 'forbidden' }, 403)
      const { reviewUpgrade } = await import('@/lib/book-upgrade-review')
      return noStoreJson(await reviewUpgrade({ ...purchase, proof }))
    }
    return noStoreJson(await bookUpgradeCheckout(purchase, body))
  } catch (error) {
    if (error instanceof UpgradeConflict) return noStoreJson({ error: error.message }, 409)
    return checkoutOwnerErrorResponse(error) ?? noStoreJson({ error: 'upgrade_unavailable' }, 503)
  }
}
