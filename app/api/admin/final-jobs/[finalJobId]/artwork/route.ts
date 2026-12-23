import { requireAdminCustomer } from '@/lib/adminAuth'
import { noStoreJson } from '@/lib/http-response'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { prepareArtworkPages } from '@/lib/final-artwork-admin'

export async function GET(_request: Request, context: { params: Promise<{ finalJobId: string }> }) {
  if (!await requireAdminCustomer()) return noStoreJson({error: 'Admin access required'}, {status: 403})
  const {finalJobId} = await context.params
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(finalJobId)) {
    return noStoreJson({error: 'Invalid book'}, {status: 400})
  }
  const {data,error} = await supabaseAdmin.rpc('read_purchase_artwork_for_review', {p_final_job: finalJobId})
  if (error) return noStoreJson({error: 'Could not load book artwork'}, {status: 503})
  if (!data?.length) return noStoreJson({error: 'Book artwork unavailable'}, {status: 404})
  try {
    const pages = await prepareArtworkPages(data, async keys => {
      const signed = await supabaseAdmin.storage.from('raw-private').createSignedUrls(keys, 1200)
      if (signed.error) throw signed.error
      return new Map(signed.data.flatMap(item => item.path && item.signedUrl && !item.error ? [[item.path,item.signedUrl] as const] : []))
    })
    return noStoreJson({pages})
  } catch {
    return noStoreJson({error: 'Could not prepare book artwork. Refresh to try again.'}, {status: 503})
  }
}
