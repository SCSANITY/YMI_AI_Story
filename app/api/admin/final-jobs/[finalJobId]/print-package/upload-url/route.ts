import { noStoreJson as jsonNoStore } from '@/lib/http-response'
import { randomUUID } from 'crypto'
import { resolvePrintTarget } from '@/lib/print-purchase-server'
import { requireAdminCustomer } from '@/lib/adminAuth'
import {
  MANUAL_PRINT_PDF_BUCKET,
  ManualPrintArtifactError,
  buildManualPrintStoragePath,
  validateManualPrintUpload,
} from '@/lib/manual-print-artifact'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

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
  let upload
  try {
    upload = validateManualPrintUpload({
      fileName: body?.fileName,
      sizeBytes: body?.sizeBytes,
      contentType: body?.contentType,
    })
  } catch (error) {
    return jsonNoStore(
      { error: error instanceof Error ? error.message : 'Invalid print PDF' },
      { status: 400 }
    )
  }

  const { data: finalJob, error: finalJobError } = await supabaseAdmin
    .from('final_jobs')
    .select('final_job_id, order_id, pdf_only, released_at, proof_draft_open, proof_revision, print_status, print_released_at')
    .eq('final_job_id', finalJobId)
    .maybeSingle()
  if (finalJobError || !finalJob) {
    return jsonNoStore(
      { error: finalJobError?.message || 'Final job not found' },
      { status: 404 }
    )
  }
  if (finalJob.pdf_only) return jsonNoStore({ error: 'PDF-only books have no print package.' }, { status: 409 })
  if (!finalJob.released_at) {
    return jsonNoStore(
      { error: 'Customer PDF must be released before uploading a print PDF.' },
      { status: 409 }
    )
  }
  if (target.line?.released || (!target.scoped && (finalJob.print_status === 'released' || finalJob.print_released_at))) {
    return jsonNoStore({ error: 'Print version has already been released.' }, { status: 409 })
  }

  const expectedRevision = body.expectedRevision ?? 1
  if (finalJob.proof_draft_open || expectedRevision !== (finalJob.proof_revision ?? 1)) {
    return jsonNoStore({ error: 'Refresh the current customer proof before uploading a print PDF.' }, { status: 409 })
  }
  const artifactId = randomUUID()
  if (target.scoped && target.line) {
    const prepared = await supabaseAdmin.rpc('prepare_line_print_upload',{
      p_item:target.line.item,p_final:finalJobId,p_artifact:artifactId,p_actor:admin.customer_id,
      p_revision:body.expectedDedicationRevision,p_filename:upload.fileName,p_bytes:upload.sizeBytes,
    }).setHeader('x-proof-revision',String(expectedRevision))
    if (prepared.error || typeof prepared.data !== 'string') return jsonNoStore({error:'Print purchase or materials changed. Refresh this book.'},409)
    const path = prepared.data
    const signed = await supabaseAdmin.storage.from(MANUAL_PRINT_PDF_BUCKET).createSignedUploadUrl(path,{upsert:false})
    if (signed.error || !signed.data) return jsonNoStore({error:'Could not prepare upload.'},503)
    return jsonNoStore({artifactId,storagePath:path,bucket:MANUAL_PRINT_PDF_BUCKET,token:signed.data.token,signedUrl:signed.data.signedUrl})
  }
  let storagePath
  try {
    storagePath = buildManualPrintStoragePath(finalJob.order_id, artifactId)
  } catch (error) {
    const message = error instanceof ManualPrintArtifactError ? error.message : 'Invalid print PDF identity'
    return jsonNoStore({ error: message }, { status: 409 })
  }

  const { data: signed, error: signedError } = await supabaseAdmin.storage
    .from(MANUAL_PRINT_PDF_BUCKET)
    .createSignedUploadUrl(storagePath, { upsert: false })
  if (signedError || !signed) {
    return jsonNoStore({ error: signedError?.message || 'Failed to prepare print PDF upload' }, { status: 500 })
  }

  const { error: createError } = await supabaseAdmin.rpc('materials_create_print_artifact', {
    p_final_job_id: finalJobId,
    p_artifact_id: artifactId,
    p_storage_path: storagePath,
    p_original_filename: upload.fileName,
    p_declared_size_bytes: upload.sizeBytes,
    p_content_type: upload.contentType,
    p_admin_customer_id: admin.customer_id,
    p_expected_dedication_revision:body.expectedDedicationRevision,
  }).setHeader('x-proof-revision', String(expectedRevision))
  if (createError) {
    const conflict = createError.code === 'PT409' || /released|must be released|no longer|materials_print_/i.test(createError.message)
    return jsonNoStore(
      { error: createError.message || 'Failed to register print PDF revision' },
      { status: conflict ? 409 : 500 }
    )
  }

  return jsonNoStore({
    artifactId,
    bucket: MANUAL_PRINT_PDF_BUCKET,
    storagePath,
    token: signed.token,
    signedUrl: signed.signedUrl,
  })
}
