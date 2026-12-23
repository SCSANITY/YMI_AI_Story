import {
  buildFinalReviewMutationPlan,
  type FinalReviewMutationPlan,
} from '@/lib/final-review-mutation-contract'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export async function loadFinalReviewMutationPlan(args: {
  finalJobId: string
  jobId: string
  totalPages: number
  reviewPageIndices?: number[]
}): Promise<FinalReviewMutationPlan> {
  const [pageIndicesResult, linkedJobResult] = await Promise.all([
    args.reviewPageIndices
      ? Promise.resolve({ data: args.reviewPageIndices.map((page_index) => ({ page_index })), error: null })
      : supabaseAdmin
          .from('final_job_pages')
          .select('page_index')
          .eq('final_job_id', args.finalJobId),
    supabaseAdmin
      .from('jobs')
      .select('output_assets,artwork_mode:input_snapshot->>final_artwork_mode,purchased_preview:input_snapshot->purchased_preview')
      .eq('job_id', args.jobId)
      .maybeSingle(),
  ])

  if (pageIndicesResult.error || !pageIndicesResult.data?.length) {
    throw new Error(pageIndicesResult.error?.message || 'Failed to load Final review page coverage')
  }
  if (linkedJobResult.error || !linkedJobResult.data) {
    throw new Error(linkedJobResult.error?.message || 'Failed to load linked Final output metadata')
  }

  // Only the verified automatic cover can come from another Job.
  // The review pages and all mutation destinations belong to this purchase.
  let coverJobId = args.jobId
  if (linkedJobResult.data.artwork_mode === 'purchased_preview_v1') {
    const { data, error } = await supabaseAdmin.rpc('final_artwork_origin', { p_job: args.jobId })
    if (error || typeof data !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data)) {
      throw new Error('Failed to verify purchased artwork origin')
    }
    coverJobId = data
  }

  return buildFinalReviewMutationPlan({
    outputAssets: linkedJobResult.data.output_assets,
    jobId: coverJobId,
    artworkMode: linkedJobResult.data.artwork_mode,
    purchasedPreview: linkedJobResult.data.purchased_preview,
    totalPages: args.totalPages,
    reviewPageIndices: pageIndicesResult.data.map((page) => Number(page.page_index)),
  })
}
