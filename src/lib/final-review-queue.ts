import type { FinalJobSummary } from './finalReview'
import { proofReplyDueAt } from './proof-review-clock'

export const reviewStages = ['active', 'all', 'reply_check', 'pdf_review', 'print_pending', 'completed', 'delivered'] as const
export type FinalReviewQueueFilter = typeof reviewStages[number]

export function finalLifecycle(job: FinalJobSummary) {
  const order = job.orders?.order_status
  if (order === 'cancelled' || order === 'refunded') return order
  if (!job.pdf_only && order === 'delivered') return 'delivered'
  if (!job.pdf_only && job.purchase_print_stage === 'unlinked') return 'unlinked'
  const printed = (job.purchase_print_stage ?? job.print_status) === 'released'
  return !job.proof_draft_open && job.review_status === 'released' && (job.pdf_only || printed)
    ? 'completed' : 'active'
}

export function jobMatchesQueueFilter(job: FinalJobSummary, filter: FinalReviewQueueFilter, now = Date.now()) {
  if (filter === 'all') return true
  const state = finalLifecycle(job)
  if (state !== 'active') return state === filter
  if (filter === 'pdf_review') return !!job.proof_draft_open || job.review_status !== 'released'
  if (filter === 'reply_check') return (proofReplyDueAt(job) ?? Infinity) <= now
  if (filter === 'print_pending') return !job.pdf_only && !job.proof_draft_open && job.review_status === 'released'
  return filter === 'active'
}
