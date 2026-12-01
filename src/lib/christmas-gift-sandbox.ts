// Real payment and production data must stay disconnected until joint fulfilment is reviewed.
export function giftTestCheckoutEnabled() {
  const loopback = (value: string | undefined) => {
    try {
      return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(value || '').hostname)
    } catch {
      return false
    }
  }
  return (
    process.env.VERCEL_ENV !== 'production' &&
    process.env.BOOK_SONG_TEST_CHECKOUT === '1' &&
    /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY || '') &&
    loopback(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL) &&
    loopback(process.env.NEXT_PUBLIC_SUPABASE_URL)
  )
}
