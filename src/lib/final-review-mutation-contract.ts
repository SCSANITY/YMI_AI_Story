import { getFinalPageRevisionPath, type FinalArtifactScope } from '@/lib/final-review-artifact-paths'
import {
  parseFinalPageMetadataContract,
  type FinalPageRole,
} from '@/lib/final-page-metadata'

type FinalReviewMutationPage = {
  page_index: number
  output_order: number
  storage_page_number: number
  role: FinalPageRole
}

export type FinalReviewMutationPlan = {
  schema_version: 3
  asset_layout: 'single-page'
  pages: FinalReviewMutationPage[]
  purchasedCover?: { pageIndex: number; path: string }
}

export class FinalReviewMutationContractError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FinalReviewMutationContractError'
  }
}

const STANDARD_REPLACEMENT_PAGE_STATUSES = [
  'pending_review',
  'approved',
  'replaced',
  'needs_fix',
] as const

const INACTIVE_FINAL_JOB_STATUSES = new Set(['manual_pending', 'failed', 'needs_fix', 'review_pending'])

export function canUploadIntoEmptyFinalPage(finalJobStatus: string): boolean {
  return INACTIVE_FINAL_JOB_STATUSES.has(finalJobStatus)
}

export function getFinalReplacementClaimablePageStatuses(finalJobStatus: string): string[] {
  return canUploadIntoEmptyFinalPage(finalJobStatus)
    ? [...STANDARD_REPLACEMENT_PAGE_STATUSES, 'manual_pending', 'queued', 'failed']
    : [...STANDARD_REPLACEMENT_PAGE_STATUSES]
}

export function buildFinalReviewMutationPlan(args: {
  jobId?: string
  artworkMode?: unknown
  purchasedPreview?: unknown
  outputAssets: unknown
  totalPages: number
  reviewPageIndices: number[]
}): FinalReviewMutationPlan {
  if (
    !Number.isInteger(args.totalPages) ||
    args.totalPages <= 0 ||
    args.reviewPageIndices.length !== args.totalPages ||
    new Set(args.reviewPageIndices).size !== args.reviewPageIndices.length ||
    args.reviewPageIndices.some((pageIndex) => !Number.isInteger(pageIndex) || pageIndex < 0)
  ) {
    throw new FinalReviewMutationContractError('Final review mutation page coverage mismatch')
  }

  let contract
  try {
    contract = parseFinalPageMetadataContract({
      outputAssets: args.outputAssets,
      totalPages: args.totalPages,
      pageIndices: args.reviewPageIndices,
    })
  } catch (error) {
    throw new FinalReviewMutationContractError(
      error instanceof Error ? error.message : 'Invalid Final output metadata'
    )
  }
  const pages = contract.pages.map((page) => ({
    page_index: page.page_index,
    output_order: page.output_order,
    storage_page_number: page.output_order + 1,
    role: page.role,
  }))

  const plan: FinalReviewMutationPlan = {
    schema_version: contract.schemaVersion,
    asset_layout: contract.assetLayout,
    pages,
  }
  if (args.artworkMode === 'purchased_preview_v1' && args.jobId &&
      args.purchasedPreview && typeof args.purchasedPreview === 'object') {
    const preview = args.purchasedPreview as Record<string, unknown>
    const match = typeof preview.cover_path === 'string' && preview.cover_path.match(
      /^jobs\/\d{4}\/\d{2}\/\d{2}\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/attempt_\d{3,}\/output\/page_\d{2,6}(?:_full)?\.(png|webp|jpe?g)$/
    )
    const cover = pages.find(page => page.role === 'final_front_cover')
    if (cover?.output_order === 0 && preview.bucket === 'raw-private' && match && match[1] === preview.job_id) {
      plan.purchasedCover = { pageIndex: cover.page_index, path: `jobs/${args.jobId}/artwork/page_${cover.page_index}/source.${match[2]}` }
    }
  }
  return plan
}

export function resolveFinalReviewMutationPage(
  plan: FinalReviewMutationPlan,
  pageIndex: number
): FinalReviewMutationPage {
  const page = plan.pages.find((candidate) => candidate.page_index === pageIndex)
  if (!page) {
    throw new FinalReviewMutationContractError(`Final review page ${pageIndex} is outside the job contract`)
  }
  return page
}

export function getFinalPageManualRevisionPath(
  scope: FinalArtifactScope,
  storagePageNumber: number,
  reviewIntentId: string
) {
  const safeIntentId = reviewIntentId.trim().toLowerCase()
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(safeIntentId)) {
    throw new FinalReviewMutationContractError('Invalid replacement review intent')
  }
  return getFinalPageRevisionPath(scope, storagePageNumber, 'manual', safeIntentId)
}
