import type { CheckoutCurrency } from '@/lib/locale-pricing'

export type CheckoutQuote = {
  currency: CheckoutCurrency
  totalMinor: number
  subtotalUsd: number
  productDiscountUsd: number
  shippingDiscountUsd: number
  multiBookDiscountUsd: number
  shippingAmountUsd: number
  originalShippingAmountUsd: number | null
}

// Client amounts express what was reviewed. Only server prices are charged.
// Compare the full displayed breakdown even when two differences cancel out.
export function matchesReviewedQuote(reviewed: unknown, actual: CheckoutQuote) {
  if (!reviewed || typeof reviewed !== 'object') return false
  const prior = reviewed as Partial<CheckoutQuote>
  if (prior.currency !== actual.currency || prior.totalMinor !== actual.totalMinor) return false
  return (['subtotalUsd', 'productDiscountUsd', 'shippingDiscountUsd', 'multiBookDiscountUsd',
    'shippingAmountUsd', 'originalShippingAmountUsd'] as const).every(key => {
    const before = prior[key], after = actual[key]
    if (after === null) return before === null
    return typeof before === 'number' && Number.isFinite(before) && Math.round(before * 100) === Math.round(after * 100)
  })
}
