import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { FinalArtifactConflict, isLegacyFinalManualPage, isScopedFinalApprovedPage, type FinalArtifactScope } from '@/lib/final-review-artifact-paths'

export async function publishedPageSources(scope: FinalArtifactScope, pages: { page_index: number; approved_output_path: string }[]) {
  const manualPaths = new Map<number, string>()
  if (pages.some(page => typeof page?.approved_output_path === 'string' &&
      isLegacyFinalManualPage(scope.orderId, page.approved_output_path))) {
    const manual = await supabaseAdmin.from('final_job_pages')
      .select('page_index,manual_output_path,approved_output_path').eq('final_job_id', scope.finalJobId).eq('approved_source', 'manual')
    if (manual.error) throw manual.error
    for (const row of manual.data) {
      if (row.manual_output_path && row.approved_output_path === row.manual_output_path) {
        manualPaths.set(row.page_index, row.manual_output_path)
      }
    }
  }
  return pages.map((page, index) => {
    const path = page?.approved_output_path
    if (page?.page_index !== index || typeof path !== 'string' ||
        !(isScopedFinalApprovedPage(scope, path) ||
          (isLegacyFinalManualPage(scope.orderId, path) && manualPaths.get(index) === path))) {
      throw new FinalArtifactConflict('Cannot verify the published page source.')
    }
    return path
  })
}
