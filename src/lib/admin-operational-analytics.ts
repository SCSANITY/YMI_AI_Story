export const metrics = ['New previews', 'New orders', 'Paid orders'] as const
export type Metric = 'preview' | 'order' | 'paid'
export const metricKeys: Metric[] = ['preview', 'order', 'paid']
export type Period = 1 | 7 | 30
export type RecordKind = 'preview' | 'order'
export type ActivityRow = {
  id: string
  kind: RecordKind
  title: string
  identity: string
  identityKey?: string
  status: string
  created: string
  paid?: string | null
  amount?: string
  image?: string
}
export type ActivityDetail = {
  row: ActivityRow
  related: ActivityRow[]
  cart: boolean
  personalisation?: { child: string | null; age: string | null; language: string | null }
  media?: {
    photo?: string
    spreads: { label: string; left?: string; right?: string }[]
  }
}
export type PageRows = { rows: ActivityRow[]; more: boolean }
export type Overview = {
  period: Period
  until: string
  start: string
  series: number[][]
  previews: ActivityRow[]
  orders: ActivityRow[]
}
const day = 86400000
const hongKongOffset = day / 3
export function reportingStart(period: Period, until: Date) {
  const midnight =
    Math.floor((until.getTime() + hongKongOffset) / day) * day - hongKongOffset
  return new Date(midnight - (period - 1) * day)
}
export function bucketSize(period: Period) {
  return period === 1 ? day / 8 : day
}
export function hkt(value: string, time = true) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Hong_Kong',
    day: 'numeric',
    month: 'short',
    ...(time
      ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' as const }
      : {}),
  }).format(new Date(value))
}
