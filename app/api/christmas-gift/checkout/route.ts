import { checkoutOwnerErrorResponse, resolveCheckoutOwner } from '@/lib/checkout-owner'
import { quoteGiftSelection } from '@/lib/gift-acceptance-voucher'
import { GiftCheckoutError, selectedGiftQuote } from '@/lib/christmas-gift-quote-server'
import { giftCheckoutMode } from '@/lib/christmas-gift-mode'
import { startGiftSession } from '@/lib/christmas-gift-session'
import { normalizeShippingAddress, recipientAddressIssue } from '@/lib/shipping-address'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { isUuid } from '@/lib/validators'

const styles = new Set(['Gentle lullaby', 'Festive pop', 'Acoustic folk', 'Holiday R&B', 'Lo-fi Hip Hop'])
const reply = (data: unknown, status: number) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function POST(request: Request) {
  if (!giftCheckoutMode()) return reply({ error: 'unavailable' }, 404)
  const origin = new URL(request.url).origin
  if (request.headers.get('origin') !== origin) return reply({ error: 'invalid_origin' }, 403)
  try {
    const b = await request.json().catch(() => null)
    const invalid = (field: string) => {
      console.info('gift_checkout_validation', {field})
      return reply({error:'invalid_gift_details', field}, 400)
    }
    if (!b || !isUuid(b.attemptId)) return invalid('attempt')
    if (!isUuid(b.faceAssetId)) return invalid('photo')
    if (b.consentVersion !== 'gift-photo-v1') return invalid('consent')
    if (typeof b.child !== 'string' || !b.child.trim() || b.child.trim().length > 80) return invalid('child')
    if (!styles.has(b.songStyle)) return invalid('songStyle')
    if (typeof b.songIdeas !== 'string') return invalid('songIdeas')
    if (typeof b.email !== 'string' || b.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email.trim())) return invalid('email')
    const ideas = b.songIdeas.trim()
    const count = /\p{Script=Han}/u.test(ideas)
      ? Array.from(new Intl.Segmenter('zh-Hant', { granularity: 'word' }).segment(ideas)).filter(
          (x) => x.isWordLike,
        ).length
      : ideas.split(/\s+/).filter(Boolean).length
    if (count > 150) return invalid('songIdeas')
    const owner = await resolveCheckoutOwner(request, { allowAnon: true, createAnonIfMissing: false })
    if (!owner) return reply({ error: 'missing_owner' }, 401)
    const physical = b.selection?.edition === 'Softcover'
    const address = physical ? normalizeShippingAddress(b.address) : {}
    const field = physical && recipientAddressIssue(address)
    if (field) {
      console.info('gift_checkout_validation', {field})
      return reply({ error:'missing_address', field }, 400)
    }
    const selection = { ...b.selection }
    if (physical) selection.destination = { country: address.country, city: address.city, zip: address.zip }
    const {quote, code} = await quoteGiftSelection(selection)
    const q = selectedGiftQuote(quote, b.method)
    if (q.total !== b.expectedTotalMinor) return reply({ error: 'quote_changed' }, 409)
    // Old open tabs must reproduce the age and English song key in their original request hash.
    const legacyAge = selection.bookLanguage === undefined && Number.isInteger(b.age) && b.age >= 0 && b.age <= 2147483647 ? b.age : null
    const frozenQuote = legacyAge === null ? q : { ...q, songLanguage: 'en' }
    const { data: orderId, error } = await supabaseAdmin.rpc(code ? 'submit_book_song_order' : 'start_book_song_order', {
      ...(code ? { p_use_voucher: true } : {}),
      p_attempt: b.attemptId,
      p_owner_type: owner.ownerType,
      p_owner: owner.ownerType === 'anon' ? owner.anonSessionId : owner.customerId,
      p_story: selection.story,
      p_format: physical ? 'softcover' : 'digital',
      p_quantity: q.quantity,
      p_face: b.faceAssetId,
      p_consent: b.consentVersion,
      p_child: b.child.trim(),
      p_age: legacyAge,
      p_style: b.songStyle,
      p_ideas: ideas,
      p_email: b.email.trim().toLowerCase(),
      p_address: address,
      p_quote: code ? {...frozenQuote, _code:code} : frozenQuote,
    })
    if (error) {
      if (error.code === 'PGR05') return reply({ error: 'voucher_unavailable' }, 409)
      if (error.code === 'PT409') return reply({ error: 'gift_order_conflict' }, 409)
      if (error.code === '42501') return reply({ error: 'gift_photo_unavailable' }, 403)
      throw new Error('Gift order write failed')
    }
    if (!isUuid(orderId)) throw new Error('Missing gift order')
    return reply(await startGiftSession(orderId, owner.ownerType === 'anon', origin), 200)
  } catch (error) {
    return (
      checkoutOwnerErrorResponse(error) ??
      (error instanceof GiftCheckoutError
        ? reply({ error: error.message }, error.status)
        : reply({ error: 'checkout_unavailable' }, 503))
    )
  }
}
