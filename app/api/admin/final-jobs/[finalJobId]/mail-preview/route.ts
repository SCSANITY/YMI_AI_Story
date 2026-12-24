import { resolvePrintTarget } from '@/lib/print-purchase-server'
import { isGiftCreation } from '@/lib/gift-song'
import { personalisedPdf, frontPageIndex, pdfEmailCover } from '@/lib/pdf-email-cover'
import { emailAsset } from '@/components/emails/EmailLayout'
import { proofEditRevision } from '@/lib/proof-edit-revision'
import { releaseTemplateSnapshot } from '@/lib/release-template-snapshot'
import { pdfDeliverySubject } from '@/lib/order-email-subjects'
import { PRINT_RELEASED_SUBJECT } from '@/components/emails/PrintReleasedEmail'
import { noStoreJson } from '@/lib/http-response'
import { requireAdminCustomer } from '@/lib/adminAuth'
import { purchasedLineEdition } from '@/lib/package-pricing'
import { isScopedFinalApprovedPage, isLegacyFinalManualPage } from '@/lib/final-review-artifact-paths'
import { isStandardPhysicalBook, resolveFinalJobDisplayTitle, standardStoryTitle } from '@/lib/personalized-book-title'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export async function POST(request: Request, context: { params: Promise<{ finalJobId: string }> }) {
  if (!await requireAdminCustomer()) return noStoreJson({ error: 'Admin access required' }, { status: 403 })
  const { finalJobId } = await context.params
  const body = await request.json().catch(() => null)
  if (!['pdf','print'].includes(body?.kind) || typeof body.note !== 'string' || body.note.length > 4000) {
    return noStoreJson({ error: 'Invalid mail preview' }, { status: 400 })
  }
  const { data: book, error } = await supabaseAdmin.from('final_jobs')
    .select('upgrade_id,job_id,cart_item_id,order_id,creation_id,template_id,proof_draft_sequence,proof_revision,proof_draft_open,creations:creations(customize_snapshot,templates:templates(name)),purchased_line:cart_items!final_jobs_cart_item_id_fkey(cart_item_id,order_id,creation_id,final_job_id,status,product_type,package_type,quantity)')
    .eq('final_job_id',finalJobId).maybeSingle()
  if (error || !book) return noStoreJson({ error: 'Cannot load book' }, { status: 404 })
  if (body.revision !== proofEditRevision(book)) {
    return noStoreJson({ error: 'Proof changed. Refresh this book.' }, { status: 409 })
  }
  const target = body.kind === 'print' ? await resolvePrintTarget(finalJobId,body.item).catch(() => null) : null
  if (body.kind === 'print' && !target) return noStoreJson({error:'Select the print purchase.'},409)
  const orderId = target?.line?.order ?? book.order_id
  const { data: order } = await supabaseAdmin.from('orders').select('display_id,email,created_at,checkout_currency,first_name:shipping_address->>firstName')
    .eq('order_id',orderId).maybeSingle()
  if (!order?.email) return noStoreJson({ error: 'Order recipient unavailable' }, { status: 409 })
  const purchase = Array.isArray(book.purchased_line) ? book.purchased_line[0] : book.purchased_line
  const edition = book.upgrade_id ? 'supreme' : purchase?.order_id === book.order_id && purchase.cart_item_id === book.cart_item_id
    ? purchasedLineEdition(purchase.product_type, purchase.package_type) : null
  let coverImageUrl: string | undefined
  let expectedCover: string | undefined
  if (body.kind === 'pdf') {
    const personalised = personalisedPdf(book.creations)
    const source = personalised ? await supabaseAdmin.from('jobs').select('output_assets').eq('job_id', book.job_id).maybeSingle() : null
    const index = frontPageIndex(source?.data?.output_assets)
    if (personalised && index === undefined) return noStoreJson({ error: 'Cannot verify the front cover. Refresh this book.' }, 409)
    const pages = supabaseAdmin.from('final_job_pages')
      .select('approved_output_path,approved_source,manual_output_path')
      .eq('final_job_id', finalJobId)
    const { data: cover } = await (index === undefined ? pages.order('page_index').limit(1) : pages.eq('page_index', index)).maybeSingle()
    const path = cover?.approved_output_path
    if (path && (isScopedFinalApprovedPage({ orderId: book.order_id, finalJobId }, path) ||
      (cover.approved_source === 'manual' && path === cover.manual_output_path && isLegacyFinalManualPage(book.order_id, path)))) {
      const storage = supabaseAdmin.storage.from('raw-private')
      if (personalised) {
        const prepared = await pdfEmailCover({ path, approvedSource: cover.approved_source, revision: body.revision, job: finalJobId }, async () => {
          const { data } = await storage.download(path)
          if (!data) throw Error('Cover unavailable')
          return Buffer.from(await data.arrayBuffer())
        })
        expectedCover = prepared.stamp
        if (prepared.image) coverImageUrl = 'data:image/jpeg;base64,' + prepared.image.content.toString('base64')
      }
      if (!coverImageUrl) {
        try { coverImageUrl = (await storage.createSignedUrl(path, 300)).data?.signedUrl }
        catch { coverImageUrl = undefined }
        if (!coverImageUrl) expectedCover = expectedCover?.replace(/\.link$/, '.placeholder')
      }
    }
    if (personalised && !expectedCover) return noStoreJson({ error: 'Review the approved front cover before release.' }, 409)
  }
  const requiresSong = body.kind === 'pdf' && isGiftCreation(book.creations)
  let expectedSongPath: string | undefined
  if (requiresSong) {
    const selected = await supabaseAdmin.from('book_song_candidates').select('storage_path')
      .eq('final_job_id',finalJobId).eq('revision',body.revision).maybeSingle()
    if (selected.error) return noStoreJson({error:'Could not read the selected song'},{status:503})
    if (!selected.data) return noStoreJson({error:'Select the finished song before reviewing the release email.'},{status:409})
    expectedSongPath=selected.data.storage_path
  }
  const standardPhysical = isStandardPhysicalBook(edition, book.creations)
  const title = standardPhysical ? standardStoryTitle(book.creations) : resolveFinalJobDisplayTitle(book)
  if (standardPhysical && body.kind === 'print' && !title) {
    return noStoreJson({ error: 'The story title is missing for this book.' }, { status: 409 })
  }
  const upgradeOffer = body.kind === 'pdf' && edition === 'basic' && purchase && !isGiftCreation(book.creations) && process.env.BOOK_UPGRADE_LAUNCH_AT
    ? await (await import('@/lib/book-upgrade-offer')).deliveryOffer(order, purchase.quantity, title)
    : undefined
  const {html,fingerprint}=await releaseTemplateSnapshot({upgradeOffer,kind:body.kind,orderId,displayId:order.display_id,
    gift:isGiftCreation(book.creations),standardPhysical,bookTitle:title,firstName:order.first_name,edition,coverImageUrl})
  return noStoreJson({ html, fingerprint, requiresSong, expectedSongPath, expectedCover, cover:coverImageUrl || emailAsset('cover-placeholder.png'),seal:emailAsset('seal.png'), title, recipient:order.email,
    subject:body.kind === 'print' ? PRINT_RELEASED_SUBJECT : pdfDeliverySubject(edition === 'basic' || edition === 'supreme' || (isGiftCreation(book.creations) && edition !== 'digital'), order.display_id || book.order_id) })
}
