import { fromMinorUnit, toMinorUnit, type CheckoutCurrency } from './locale-pricing'

export type PaidAmount = { currency: CheckoutCurrency; minor: number }
export type PaidUpgrade = PaidAmount & { paidAt: string }

type UpgradePaymentRow = {
  currency: CheckoutCurrency
  amount_minor: number
  paid_at: string | null
}

export function paidUpgrade(rows: UpgradePaymentRow[] | null): PaidUpgrade | null {
  const row = rows?.find(attempt => attempt.paid_at)
  if (!row?.paid_at) return null
  return { currency: row.currency, minor: row.amount_minor, paidAt: row.paid_at }
}

export function paidTotals(original: number, currency: CheckoutCurrency, upgrades: PaidUpgrade[]): PaidAmount[] {
  const totals = new Map<CheckoutCurrency, number>([[currency, toMinorUnit(original, currency)]])
  for (const entry of upgrades) {
    totals.set(entry.currency, (totals.get(entry.currency) ?? 0) + entry.minor)
  }
  return Array.from(totals, ([currency, minor]) => ({ currency, minor }))
}

export function formatPaidAmount({ currency, minor }: PaidAmount) {
  return new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'code' })
    .format(fromMinorUnit(minor, currency))
}
