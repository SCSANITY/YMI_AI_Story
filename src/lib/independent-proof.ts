import { createHash } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { assertFinalOutputAssetsReleasable, readStructuredFinalPdfReleaseProof } from '@/lib/finalReleaseContract'
import { parseFinalPageMetadataContract } from '@/lib/final-page-metadata'
import {
  FinalArtifactConflict, getFinalPageRevisionPath, isLegacyFinalManualPage,
  isScopedFinalApprovedPage, isScopedFinalPdf,
} from '@/lib/final-review-artifact-paths'

// A retry must reach exactly the same immutable objects, even after a timeout.
function correctionId(source: string, revision: number, item: string) {
  const bytes = createHash('sha256').update(['independent-proof', source, revision, item].join('/')).digest()
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = bytes.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-')
}

const changed = 'The purchase or published proof changed. Refresh the book.'

export async function correctionChoices(source: string, revision: number) {
  const { data: book, error } = await supabaseAdmin.from('final_jobs')
    .select('job_id,order_id,cart_item_id,creation_id,proof_revision,proof_draft_open,released_at,pdf_path,print_status,print_released_at,pdf_only,upgrade_id,source_final_id')
    .eq('final_job_id', source).maybeSingle()
  if (error) throw error
  if (!book?.released_at || book.proof_revision !== revision || book.proof_draft_open ||
      book.pdf_only || book.upgrade_id || book.source_final_id) throw new FinalArtifactConflict(changed)
  const [links, execution] = await Promise.all([
    supabaseAdmin.from('cart_items')
      .select('cart_item_id,order_id,creation_id,customer_id,payment_id,product_type,package_type,orders!inner(display_id,customer_id,payment_id,paid_at,order_status,shipped_at)')
      .eq('final_job_id', book.job_id).eq('status', 'ordered'),
    supabaseAdmin.from('jobs').select('customer_id,selected_book_type').eq('job_id', book.job_id).single(),
  ])
  if (links.error || execution.error || !execution.data?.customer_id) throw new FinalArtifactConflict(changed)
  const owner = execution.data
  const items = links.data ?? []
  if (!items.length || (items.length === 1 && items[0].cart_item_id === book.cart_item_id)) {
    throw new FinalArtifactConflict(changed)
  }
  const ids = items.map(item => item.cart_item_id)
  const [prints, upgrades] = await Promise.all([
    supabaseAdmin.from('final_print_artifacts').select('cart_item_id').in('cart_item_id', ids).eq('status', 'released'),
    supabaseAdmin.from('book_upgrades').select('cart_item_id,checkout_session_id,created_at').in('cart_item_id', ids).is('expired_at', null),
  ])
  if (prints.error || upgrades.error) throw new Error('Unable to verify purchase status')
  const printed = new Set(prints.data.map(row => row.cart_item_id))
  // The write path retires abandoned, never-published reservations using the DB clock.
  const pending = new Set(upgrades.data.filter(row =>
    row.checkout_session_id || !(Date.parse(row.created_at) + 31 * 60000 <= Date.now())
  ).map(row => row.cart_item_id))
  if (book.print_released_at || book.print_status === 'released') printed.add(book.cart_item_id)
  const choices = items.flatMap(item => {
    const order = Array.isArray(item.orders) ? item.orders[0] : item.orders
    if (!order?.paid_at || order.shipped_at || !['paid', 'production'].includes(order.order_status) ||
        !order.payment_id || order.payment_id !== item.payment_id || order.customer_id !== owner.customer_id ||
        item.customer_id !== owner.customer_id || owner.selected_book_type !== (item.package_type === 'basic' ? 'Classic' : 'Signature Voice') ||
        item.product_type !== 'physical' || item.creation_id !== book.creation_id ||
        !['basic', 'supreme'].includes(item.package_type) || printed.has(item.cart_item_id)) return []
    return [{
      itemId: item.cart_item_id as string, orderId: item.order_id as string,
      displayId: order.display_id || item.order_id, pending: pending.has(item.cart_item_id),
    }]
  })
  return { book, choices }
}

async function copyVerified(source: string, destination: string) {
  const storage = supabaseAdmin.storage.from('raw-private')
  async function digest(path: string) {
    const { data, error } = await storage.download(path)
    if (error || !data?.size) throw new Error('Cannot read proof file')
    return createHash('sha256').update(new Uint8Array(await data.arrayBuffer())).digest('hex')
  }
  const expected = await digest(source)
  // A previous attempt can have succeeded before the response was lost.
  // Only the verified destination bytes count as success.
  await storage.copy(source, destination)
  if (await digest(destination) !== expected) throw new FinalArtifactConflict('The copied file differs from the published proof.')
}

export async function openIndependentProof(source: string, revision: number, item: string, actor: string) {
  const destination = correctionId(source, revision, item)
  const existing = await supabaseAdmin.from('final_jobs')
    .select('job_id,source_final_id,source_proof_revision,cart_item_id')
    .eq('final_job_id', destination).maybeSingle()
  if (existing.error) throw existing.error
  if (existing.data) {
    const copy = existing.data
    const binding = await supabaseAdmin.from('cart_items').select('final_job_id').eq('cart_item_id', item).single()
    if (copy.source_final_id !== source || copy.source_proof_revision !== revision ||
        copy.cart_item_id !== item || binding.data?.final_job_id !== copy.job_id) throw new FinalArtifactConflict(changed)
    return destination
  }
  const { book, choices } = await correctionChoices(source, revision)
  const line = choices.find(choice => choice.itemId === item)
  if (!line) throw new FinalArtifactConflict(changed)
  if (line.pending) throw new FinalArtifactConflict('Confirm the upgrade payment result before editing this book.')
  const { data: release, error } = await supabaseAdmin.from('final_proof_releases')
    .select('pdf_path,pages,output_assets').eq('final_job_id', source).eq('revision', revision).single()
  const scope = { orderId: book.order_id, finalJobId: source }
  if (error || !release || release.pdf_path !== book.pdf_path || !isScopedFinalPdf(scope, release.pdf_path) ||
      !Array.isArray(release.pages) || release.pages.length !== 31) throw new FinalArtifactConflict(changed)
  const assets = release.output_assets
  assertFinalOutputAssetsReleasable(assets, readStructuredFinalPdfReleaseProof(assets))
  parseFinalPageMetadataContract({ outputAssets: assets, totalPages: 31, pageIndices: release.pages.map(page => page.page_index) })
  const manualPaths = new Map<number, string>()
  if (release.pages.some(page => typeof page?.approved_output_path === 'string' &&
      isLegacyFinalManualPage(book.order_id, page.approved_output_path))) {
    const manual = await supabaseAdmin.from('final_job_pages')
      .select('page_index,manual_output_path,approved_output_path').eq('final_job_id', source).eq('approved_source', 'manual')
    if (manual.error) throw manual.error
    for (const row of manual.data) {
      if (row.manual_output_path && row.approved_output_path === row.manual_output_path) {
        manualPaths.set(row.page_index, row.manual_output_path)
      }
    }
  }
  const target = { orderId: line.orderId, finalJobId: destination }
  const files = release.pages.map((page, index) => {
    const path = page?.approved_output_path
    if (page?.page_index !== index || typeof path !== 'string' ||
        !(isScopedFinalApprovedPage(scope, path) ||
          (isLegacyFinalManualPage(book.order_id, path) && manualPaths.get(index) === path))) {
      throw new FinalArtifactConflict('Cannot verify the published page source.')
    }
    return { path, target: getFinalPageRevisionPath(target, index, 'manual', destination) }
  })
  files.push({ path: release.pdf_path, target: 'orders/' + line.orderId + '/final/books/' + destination + '/pdf/' + destination + '.pdf' })
  // Bound memory for large originals and wait for both transfers before retry.
  for (let offset = 0; offset < files.length; offset += 2) {
    const results = await Promise.allSettled(files.slice(offset, offset + 2).map(file => copyVerified(file.path, file.target)))
    for (const result of results) if (result.status === 'rejected') throw result.reason
  }
  const saved = await supabaseAdmin.rpc('open_independent_proof', {
    p_order: line.orderId, p_item: item, p_source: source, p_revision: revision,
    p_destination: destination, p_actor: actor,
  })
  if (saved.error?.code === 'PT409') throw new FinalArtifactConflict(saved.error.message)
  if (saved.error || saved.data !== destination) throw new Error('Could not confirm the independent proof')
  return destination
}
