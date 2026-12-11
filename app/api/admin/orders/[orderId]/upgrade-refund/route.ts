import { requireAdminCustomer } from '@/lib/adminAuth'
import { noStoreJson } from '@/lib/http-response'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { isUuid } from '@/lib/validators'

export async function POST(request: Request, context: { params: Promise<{ orderId: string }> }) {
  const admin = await requireAdminCustomer()
  if (!admin) return noStoreJson({ error: 'Forbidden' }, { status: 403 })
  const { orderId } = await context.params
  const input = await request.json().catch(() => null)
  if (!isUuid(orderId) || typeof input?.item !== 'string' || !isUuid(input.item) ||
      typeof input.payment !== 'string' || !input.payment || input.payment.length > 255 ||
      typeof input.reference !== 'string' || !/^re_[A-Za-z0-9]{1,252}$/.test(input.reference) ||
      !Number.isSafeInteger(input.minor) || input.minor <= 0) {
    return noStoreJson({ error: 'Invalid refund details' }, { status: 400 })
  }

  const {data, error} = await supabaseAdmin.rpc('record_book_upgrade_refund', {
    p_order: orderId, p_item: input.item, p_payment: input.payment,
    p_refund: input.reference, p_minor: input.minor, p_actor: admin.customer_id,
  })
  if (error) {
    const conflict = ['23505','PT409','P0002','22023'].includes(error.code)
    return noStoreJson({error: conflict ? 'Check the transaction and existing refund record.' : 'Could not confirm refund record.'},
      {status: conflict ? 409 : 503})
  }
  return noStoreJson({printHold:data})
}
