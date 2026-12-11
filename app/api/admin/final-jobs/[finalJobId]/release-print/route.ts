import { validatedReleaseNote } from '@/lib/release-mail-body'
import { noStoreJson as jsonNoStore } from '@/lib/http-response'
import { resolvePrintTarget } from '@/lib/print-purchase-server'
import { requireAdminCustomer } from '@/lib/adminAuth'
import { isUuid } from '@/lib/manual-print-artifact'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { dispatchPrintNotice } from '@/lib/print-release-notice-server'

export async function POST(
  request: Request,
  context: { params: Promise<{ finalJobId: string }> }
) {
  const admin = await requireAdminCustomer()
  if (!admin) {
    return jsonNoStore({ error: 'Admin access required' }, { status: 403 })
  }

  const { finalJobId } = await Promise.resolve(context.params)
  const body = await request.json().catch(() => ({}))
  const target = await resolvePrintTarget(finalJobId, body?.item).catch(() => null)
  if (!target) return jsonNoStore({error:'Refresh and select the book to print.'},409)
  let note: string
  try { note = validatedReleaseNote(body?.deliveryNote,'print') }
  catch (error) { return jsonNoStore({ error:error instanceof Error ? error.message : 'Invalid email body' }, { status:400 }) }
  if (!isUuid(body?.expectedArtifactId)) {
    return jsonNoStore({ error: 'Select a verified print PDF before release' }, { status: 400 })
  }
  const legacyOwnerFile = target.line?.item === target.final.cart_item_id &&
    body.expectedArtifactId === target.final.print_package_artifact_id
  if (target.scoped && target.line && !legacyOwnerFile) {
    const item = target.line.item
    const release = await supabaseAdmin.rpc('release_line_print_with_notice',{
      p_item:item,p_final:finalJobId,p_artifact:body.expectedArtifactId,p_actor:admin.customer_id,
      p_proof:body.expectedRevision,p_note:note,
    })
    if (release.error) return jsonNoStore({error:release.error.message},409)
    if (!['released','already_released'].includes(release.data)) return jsonNoStore({error:'Check the release status before retrying.'},503)
    const noticeStatus = release.data === 'released' ? await dispatchPrintNotice(finalJobId,item).catch(() => 'check_status') : undefined
    return jsonNoStore({ok:true,artifactId:body.expectedArtifactId,alreadyReleased:release.data==='already_released',noticeStatus})
  }
  const { data, error } = await supabaseAdmin.rpc('materials_release_print_with_notice', {
    p_final_job_id: finalJobId,
    p_revision: body.expectedRevision ?? 1,
    p_note: note,
    p_expected_artifact_id: body.expectedArtifactId,
    p_admin_customer_id: admin.customer_id,
  })

  if (error) {
    const conflict = /must be released|already been released|upload and verify|not verified|changed before release|signature voice|triage|materials_print_/i.test(error.message)
    return jsonNoStore(
      { error: error.message || 'Failed to release print version' },
      { status: conflict || error.code === 'PT409' ? 409 : 500 }
    )
  }

  const result = Array.isArray(data) ? data[0] : data
  if (!result?.released_at) {
    return jsonNoStore({ error: 'Print release did not return a release timestamp' }, { status: 500 })
  }

  const noticeStatus = result.release_result === 'released'
    ? await dispatchPrintNotice(finalJobId).catch(() => 'check_status')
    : undefined
  return jsonNoStore({
    ok: true,
    noticeStatus,
    finalJobId,
    artifactId: result.artifact_id ?? null,
    printReleasedAt: result.released_at,
    alreadyReleased: result.release_result === 'already_released',
    releasedBy: admin.customer_id,
  })
}
