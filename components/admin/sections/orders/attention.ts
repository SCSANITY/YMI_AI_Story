import type { OrderRow } from './types'

export const attentionLabels = {
  due: 'Reply check due',
  voice: 'Voice needed',
  manual: 'Manual override',
  reply: 'Awaiting reply',
  production: 'Awaiting production',
  upgrade: 'Upgrade follow-up',
} as const
export type Attention = keyof typeof attentionLabels
export const attentionKeys = Object.keys(attentionLabels) as Attention[]

// Count orders, not lines. One order can belong to more than one queue.
export function orderAttention(order: OrderRow, now: number): Attention[] {
  if (order.order_status !== 'paid' && order.order_status !== 'production') return []
  const books = order.books ?? []
  const flags: Record<Attention, boolean> = {
    due: books.some((b) => b.replyDueAt != null && b.replyDueAt <= now),
    voice: books.some((b) => b.voiceNeeded),
    manual: order.book_progress_manual === true,
    reply: books.some((b) => b.replyDueAt != null && b.replyDueAt > now),
    production: order.production_progress.missingJobCount > 0,
    upgrade: books.some((b) => b.upgrade && b.upgrade.stage !== 'Released for print'),
  }
  return attentionKeys.filter((key) => flags[key])
}

export function quantity(n: number, one: string, many = one + 's') {
  return n + ' ' + (n === 1 ? one : many)
}
