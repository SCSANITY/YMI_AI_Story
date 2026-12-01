import { acceptanceOffer } from '@/lib/gift-acceptance-voucher'
import { noStoreJson } from '@/lib/http-response'

export async function GET(request: Request) {
  try {
    return noStoreJson({ available: await acceptanceOffer(request) })
  } catch {
    return noStoreJson({ error: 'voucher_unavailable' }, 503)
  }
}
