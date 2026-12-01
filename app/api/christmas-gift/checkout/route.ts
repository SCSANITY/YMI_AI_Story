import { checkoutOwnerErrorResponse, resolveCheckoutOwner } from '@/lib/checkout-owner'
import { calculateGiftQuote, GiftCheckoutError, selectedGiftQuote } from '@/lib/christmas-gift-quote-server'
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
    if (
      !b ||
      !isUuid(b.attemptId) ||
      !isUuid(b.faceAssetId) ||
      b.consentVersion !== 'gift-photo-v1' ||
      typeof b.child !== 'string' ||
      !b.child.trim() ||
      b.child.trim().length > 80 ||
      !Number.isSafeInteger(b.age) ||
      b.age < 0 ||
      b.age > 2147483647 ||
      !styles.has(b.songStyle) ||
      typeof b.songIdeas !== 'string' ||
      typeof b.email !== 'string' ||
      b.email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email.trim())
    )
      return reply({ error: 'invalid_gift_details' }, 400)
    const ideas = b.songIdeas.trim()
    const count = /\p{Script=Han}/u.test(ideas)
      ? Array.from(new Intl.Segmenter('zh-Hant', { granularity: 'word' }).segment(ideas)).filter(
          (x) => x.isWordLike,
        ).length
      : ideas.split(/\s+/).filter(Boolean).length
    if (count > 150) return reply({ error: 'invalid_gift_details' }, 400)
    const owner = await resolveCheckoutOwner(request, { allowAnon: true, createAnonIfMissing: false })
    if (!owner) return reply({ error: 'missing_owner' }, 401)
    const physical = b.selection?.edition === 'Softcover'
    const address = physical ? normalizeShippingAddress(b.address) : {}
    if (physical && recipientAddressIssue(address)) return reply({ error: 'missing_address' }, 400)
    const selection = { ...b.selection }
    if (physical) selection.destination = { country: address.country, city: address.city, zip: address.zip }
    const requested = selection.useAcceptanceVoucher === true
    if (requested) delete selection.useAcceptanceVoucher
    const baseQuote = await calculateGiftQuote(selection)
    if (requested && owner.ownerType !== 'customer') return reply({ error: 'voucher_unavailable' }, 403)
    // The RPC locks the authenticated customer's grant and checks its current order
    // in the order transaction. A retry of that exact purchase can still resume.
    const q = selectedGiftQuote(requested
      ? (await import('@/lib/gift-acceptance-voucher')).acceptanceQuote(baseQuote) : baseQuote, b.method)
    if (q.total !== b.expectedTotalMinor) return reply({ error: 'quote_changed' }, 409)
    const { data: orderId, error } = await supabaseAdmin.rpc(requested ? 'submit_book_song_order' : 'start_book_song_order', {
      ...(requested ? { p_use_voucher: true } : {}),
      p_attempt: b.attemptId,
      p_owner_type: owner.ownerType,
      p_owner: owner.ownerType === 'anon' ? owner.anonSessionId : owner.customerId,
      p_story: selection.story,
      p_format: physical ? 'softcover' : 'digital',
      p_quantity: q.quantity,
      p_face: b.faceAssetId,
      p_consent: b.consentVersion,
      p_child: b.child.trim(),
      p_age: b.age,
      p_style: b.songStyle,
      p_ideas: ideas,
      p_email: b.email.trim().toLowerCase(),
      p_address: address,
      p_quote: q,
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
