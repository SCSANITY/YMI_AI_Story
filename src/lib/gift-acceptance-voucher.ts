import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { calculateGiftQuote, GiftCheckoutError, type GiftSelection } from '@/lib/christmas-gift-quote-server'

export async function readAdminVoucherEnabled() {
  const { data, error } = await supabaseAdmin.from('book_song_admin_voucher')
    .select('enabled').eq('singleton', true).single()
  if (error || !data) throw new Error('Voucher lookup failed')
  return data.enabled === true
}

export async function quoteGiftSelection(input: GiftSelection & {discountCode?: unknown; useAcceptanceVoucher?: unknown}) {
  if (!input || typeof input !== 'object') throw new GiftCheckoutError('invalid_selection', 400)
  const { discountCode, useAcceptanceVoucher, ...selection } = input
  if (useAcceptanceVoucher) throw new GiftCheckoutError('voucher_unavailable', 409)
  const quote = await calculateGiftQuote(selection)
  if (discountCode === undefined) return { quote, code: null }
  if (typeof discountCode !== 'string' || !discountCode.trim() || discountCode.length > 64 || selection.currency !== 'USD')
    throw new GiftCheckoutError('voucher_unavailable', 409)
  const code = discountCode.trim().toUpperCase()
  const {data, error} = await supabaseAdmin.rpc('book_song_code_available', {p_code:code})
  if (error) throw new Error('Gift code lookup failed')
  if (data !== true) throw new GiftCheckoutError('voucher_unavailable', 409)
  const voucher = 'gift-order-usd-one'
  if (quote.shippingMode === 'prepaid') return {
    code, quote: {...quote, voucher, methods: quote.methods.map(m => ({...m, total:100}))},
  }
  return { code, quote: {...quote, voucher, total:100} }
}
