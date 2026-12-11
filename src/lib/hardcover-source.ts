import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { publishedPageSources } from '@/lib/published-page-sources'
import { ApprovedSourceExportError, buildApprovedSourceExportPlan } from '@/lib/admin-approved-source-export'

type VoiceReview = { upgrade_id: string; order_id: string; cart_item_id: string }
async function hardcoverReceipt(book: VoiceReview) {
  const result = await supabaseAdmin.from('book_upgrades')
    .select('source_final_id,source_revision').eq('upgrade_id', book.upgrade_id)
    .eq('cart_item_id', book.cart_item_id).eq('source_package', 'basic').eq('target_package', 'supreme')
    .not('paid_at', 'is', null).single()
  if (result.error || !result.data) throw new ApprovedSourceExportError('Cannot identify the paid Hardcover upgrade.')
  return result.data
}

export async function hardcoverSummary(book: VoiceReview) {
  const receipt = await hardcoverReceipt(book)
  const revision = receipt.source_revision
  const source = receipt.source_final_id
  const original = await supabaseAdmin.from('final_jobs').select('order_id,cart_item_id,proof_revision,email_sent_at')
    .eq('final_job_id', source).single()
  if (original.error) throw original.error
  const ownLine = original.data.order_id === book.order_id && original.data.cart_item_id === book.cart_item_id
  if (ownLine && revision === original.data.proof_revision && original.data.email_sent_at) {
    return { revision, deliveredAt: original.data.email_sent_at as string }
  }
  const key = ownLine ? 'final_delivery:' + source + (revision > 1 ? ':rev:' + revision : '')
    : 'final_delivery:' + source + ':line:' + book.cart_item_id + ':rev:' + revision
  const event = await supabaseAdmin.from('email_events').select('sent_at').eq('order_id', book.order_id)
    .eq('final_job_id', source).eq('idempotency_key', key).eq('status', 'sent').maybeSingle()
  if (event.error) throw event.error
  return { revision, deliveredAt: event.data?.sent_at ?? null }
}

export async function hardcoverExportPlan(book: VoiceReview, displayTitle: string) {
  const receipt = await hardcoverReceipt(book)
  const source = receipt.source_final_id
  const { data, error } = await supabaseAdmin.from('final_proof_releases')
    .select('pages,output_assets,source:final_jobs!final_proof_releases_final_job_id_fkey(order_id)')
    .eq('final_job_id', source).eq('revision', receipt.source_revision).single()
  const owner = Array.isArray(data?.source) ? data.source[0] : data?.source
  if (error || !owner?.order_id || !Array.isArray(data?.pages) || data.pages.length !== 31) {
    throw new ApprovedSourceExportError('Cannot verify the published Hardcover pages.')
  }
  const paths = await publishedPageSources({ orderId: owner.order_id, finalJobId: source }, data.pages)
  const reviewPages = paths.map((path, page_index) => ({
    page_index, status: 'approved', approved_output_path: path, approved_source: null, reviewed_at: null,
  }))
  return buildApprovedSourceExportPlan({
    finalJobId: source, displayTitle: displayTitle + ' Hardcover v' + receipt.source_revision,
    generatedAt: new Date().toISOString(), outputAssets: data.output_assets, totalPages: paths.length,
    reviewPages, selectedPageIndices: reviewPages.map(page => page.page_index),
  })
}
