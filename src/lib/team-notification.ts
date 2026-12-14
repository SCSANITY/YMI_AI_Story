import { readGiftOrderAmounts } from './christmas-gift-pricing'
import { convertUsdToCurrency, fromMinorUnit, toMinorUnit, type CheckoutCurrency } from './locale-pricing'
import { shippingDiscountPresentation } from './shipping-pricing'

export type Money = { minor: number; currency: CheckoutCurrency }
export type Detail = { label: string; value: string; note?: string; total?: boolean }
export type TeamMessage = {
  displayId: string
  time: string
  amount: Money
  books: { title: string; edition: string; quantity: number; price?: string; upgraded?: boolean }[]
  production?: Detail[]
  payment: Detail[]
  contact: Detail[]
  orderUrl: string
}

export function money({ minor, currency }: Money) {
  if (!Number.isSafeInteger(minor)) throw new Error('Invalid paid amount')
  const digits = toMinorUnit(1, currency) === 1 ? 0 : 2
  const amount = fromMinorUnit(Math.abs(minor), currency)
  return (
    (minor < 0 ? '− ' : '') +
    currency +
    ' ' +
    amount.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  )
}

export function teamSubject(message: TeamMessage) {
  const count = message.books.reduce((n, b) => n + b.quantity, 0)
  return message.books.some((book) => book.upgraded)
    ? `書本升級 #${message.displayId}｜+${money(message.amount)} · Signature Voice`
    : `新訂單 #${message.displayId}｜${money(message.amount)} · ${count} 本`
}

export function hongKongTime(date: string) {
  return (
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Hong_Kong',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .format(new Date(date))
      .replace(/(\d+)\/(\d+)\/(\d+), /, '$3/$2/$1 ') + ' HKT'
  )
}

type Discounts = {
  product: number
  productNote?: string
  shipping: number
  shippingNote?: string
  multi: number
}
type Receipt = {
  lines: { unitUsd: number; quantity: number }[]
  original: Money
  shipping: number
  snapshot: Record<string, unknown> | null
  discounts: Discounts
}

// Use the same cumulative currency rounding as Checkout. Never use today's promotional rules.
export function paymentBreakdown({ lines, original, shipping, snapshot, discounts }: Receipt) {
  const { currency, minor } = original
  const rows: Detail[] = []
  const prices: string[] = []
  const format = (amount: number) => money({ currency, minor: amount })
  const gift = lines.length === 1 && readGiftOrderAmounts(snapshot, currency, lines[0].quantity)
  if (gift) {
    const subtotal = toMinorUnit(gift.unit, currency) * lines[0].quantity
    const delivery = Number(snapshot?.shippingDueNow)
    if (toMinorUnit(gift.total, currency) !== minor) return { rows, prices }
    rows.push({ label: '書本小計', value: format(subtotal) })
    if (subtotal + delivery > minor)
      rows.push({ label: '禮品訂單優惠', value: format(minor - subtotal - delivery) })
    rows.push({ label: '運費', value: format(delivery) })
    return { rows, prices: [format(subtotal)] }
  }

  const convert = (usd: number) => toMinorUnit(convertUsdToCurrency(usd, currency), currency)
  let balance = 0
  for (const line of lines) {
    const before = convert(balance)
    balance += (Math.round(line.unitUsd * 100) * line.quantity) / 100
    prices.push(format(convert(balance) - before))
  }
  rows.push({ label: '書本小計', value: format(convert(balance)) })
  function add(label: string, usd: number, note?: string) {
    const before = convert(balance)
    balance += usd
    rows.push({ label, value: format(convert(balance) - before), note })
  }
  if (discounts.product || discounts.productNote) add('商品折扣', -discounts.product, discounts.productNote)
  if (discounts.multi) add('多本優惠', -discounts.multi, '自動套用')
  const { originalAmountUsd } = shippingDiscountPresentation(shipping, snapshot)
  add('運費', originalAmountUsd)
  if (originalAmountUsd > shipping) add('運費優惠', shipping - originalAmountUsd, '自動套用')
  if (discounts.shipping || discounts.shippingNote)
    add('運費折扣', -Math.min(shipping, discounts.shipping), discounts.shippingNote)
  if (convert(balance) !== minor) {
    // A changed exchange rate must never turn a reconstructed quote into a false receipt.
    const applied = rows.filter((r) => r.note || r.label === '商品折扣' || r.label === '運費折扣')
    return {
      prices: [],
      rows: [
        ...applied.map((r) => ({ ...r, value: '已套用' })),
        { label: '金額明細', value: '請在 Admin 核對' },
      ],
    }
  }
  return { rows, prices }
}

export function receiptTotals(original: Money, upgrades: Money[], paidAt: string): Detail[] {
  if (!upgrades.length) return [{ label: '訂單實付', value: money(original), total: true }]
  const rows: Detail[] = [
    { label: '原訂單付款', value: paidAt },
    { label: '原訂單實付', value: money(original) },
  ]
  const extra = new Map<CheckoutCurrency, number>()
  for (const u of upgrades) extra.set(u.currency, (extra.get(u.currency) ?? 0) + u.minor)
  for (const [currency, minor] of extra) rows.push({ label: '累計升級款', value: money({ currency, minor }) })
  extra.set(original.currency, original.minor + (extra.get(original.currency) ?? 0))
  for (const [currency, minor] of extra)
    rows.push({ label: '累計實付', value: money({ currency, minor }), total: true })
  return rows
}
