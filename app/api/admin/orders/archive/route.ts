import { requireAdminCustomer } from '@/lib/adminAuth'
import { noStoreJson as json } from '@/lib/http-response'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { isUuid } from '@/lib/validators'

export async function POST(request: Request) {
  const admin = await requireAdminCustomer()
  if (!admin) return json({ error: 'Forbidden' }, { status: 403 })
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    return json({ error: 'JSON required' }, { status: 415 })

  const body = await request.json().catch(() => null)
  const { ids, action, confirmation } = body ?? {}
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    !ids.every(isUuid) ||
    new Set(ids.map((id) => id.toLowerCase())).size !== ids.length ||
    !['archive', 'restore'].includes(action) ||
    !(confirmation === null || (typeof confirmation === 'string' && /^[a-f0-9]{32}$/.test(confirmation)))
  )
    return json({ error: 'Invalid selection' }, { status: 400 })

  const { data, error } = await supabaseAdmin.rpc('admin_set_order_archive', {
    p_ids: ids,
    p_restore: action === 'restore',
    p_actor: admin.customer_id,
    p_confirmation: confirmation,
  })
  if (error || !data) return json({ error: 'Archive unavailable' }, { status: 500 })
  if (data.conflict) return json({ error: 'Selection changed' }, { status: 409 })
  return json(data)
}
