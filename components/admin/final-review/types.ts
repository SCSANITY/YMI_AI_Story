export type ReviewVersion = 'pdf' | 'print'
export type { FinalReviewQueueFilter } from '@/lib/final-review-queue'
export type ReviewPendingAction = 'approve' | 'needs_fix' | 'approve_all' | 'rerun'
export type ReviewPendingState = Record<
  string,
  { action: ReviewPendingAction; intentId: string }
>
export type UploadPendingKind = 'replacement'
export type UploadPendingState = Record<string, UploadPendingKind>
export type UploadErrorState = Record<string, string>
