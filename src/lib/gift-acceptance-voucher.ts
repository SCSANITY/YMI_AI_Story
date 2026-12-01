import { requireAdminCustomer } from '@/lib/adminAuth'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { GiftCheckoutError, type calculateGiftQuote } from '@/lib/christmas-gift-quote-server'

export async function readAdminVoucherEnabled() {
  const { data, error } = await supabaseAdmin.from('book_song_admin_voucher')
    .select('enabled').eq('singleton', true).single()
  if (error || !data) throw new Error('Voucher lookup failed')
  return data.enabled === true
}

export async function acceptanceOffer() {
  return Boolean(await requireAdminCustomer()) && await readAdminVoucherEnabled()
}

export function acceptanceQuote(quote: Awaited<ReturnType<typeof calculateGiftQuote>>) {
  if (quote.shippingMode !== 'digital' || quote.currency !== 'HKD' || quote.quantity !== 1 || quote.unit !== 7500)
    throw new GiftCheckoutError('voucher_unavailable', 409)
  return { ...quote, voucher: 'team-pdf-acceptance', listUnit: quote.unit, unit: 500, subtotal: 500, total: 500 }
}
