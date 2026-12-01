import { requireAdminCustomer } from '@/lib/adminAuth'
import { readAdminVoucherEnabled } from '@/lib/gift-acceptance-voucher'
import { noStoreJson } from '@/lib/http-response'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export async function GET() {
  if (!await requireAdminCustomer()) return noStoreJson({error:'Forbidden'},403)
  try {
    return noStoreJson({enabled:await readAdminVoucherEnabled()})
  } catch {
    return noStoreJson({error:'Could not load the test voucher.'},503)
  }
}

export async function PATCH(request: Request) {
  if (!await requireAdminCustomer()) return noStoreJson({error:'Forbidden'},403)
  const body = await request.json().catch(() => null)
  if (typeof body?.enabled !== 'boolean') return noStoreJson({error:'Choose enabled or disabled.'},400)
  const { data, error } = await supabaseAdmin.from('book_song_admin_voucher')
    .update({enabled:body.enabled}).eq('singleton',true).select('enabled').single()
  if (error || !data) return noStoreJson({error:'Could not change the test voucher.'},503)
  return noStoreJson({enabled:data.enabled})
}
