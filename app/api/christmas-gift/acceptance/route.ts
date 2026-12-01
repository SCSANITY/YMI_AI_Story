import { acceptanceOffer } from '@/lib/gift-acceptance-voucher'
import { noStoreJson } from '@/lib/http-response'

export async function GET() {
  try {
    return noStoreJson({ available: await acceptanceOffer() })
  } catch {
    return noStoreJson({ error: 'voucher_unavailable' }, 503)
  }
}
