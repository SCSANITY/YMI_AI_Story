function isLoopback(value?: string) {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(value || '').hostname)
  } catch {
    return false
  }
}

export function giftCheckoutMode(): 'live' | 'test' | null {
  const secret = process.env.STRIPE_SECRET_KEY || ''
  if (process.env.VERCEL_ENV === 'production') {
    return /^(sk|rk)_live_/.test(secret) ? 'live' : null
  }
  if (process.env.BOOK_SONG_TEST_CHECKOUT === '1' && /^(sk|rk)_test_/.test(secret) &&
      isLoopback(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL) &&
      isLoopback(process.env.NEXT_PUBLIC_SUPABASE_URL)) return 'test'
  return null
}
