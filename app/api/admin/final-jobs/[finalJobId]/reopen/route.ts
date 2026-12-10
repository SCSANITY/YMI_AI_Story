import { requireAdminCustomer } from '@/lib/adminAuth'
import { noStoreJson } from '@/lib/http-response'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { isUuid } from '@/lib/validators'
import { FinalArtifactConflict } from '@/lib/final-review-artifact-paths'
import { correctionChoices, openIndependentProof } from '@/lib/independent-proof'

export const maxDuration = 300

function correctionError(error: unknown) {
  if (error instanceof FinalArtifactConflict) return noStoreJson({ error: error.message }, { status: 409 })
  return noStoreJson({ error: 'Could not verify the correction. Retry to check the saved files.' }, { status: 503 })
}

export async function GET(request: Request, context: { params: Promise<{ finalJobId: string }> }) {
  if (!await requireAdminCustomer()) return noStoreJson({ error: 'Admin access required' }, { status: 403 })
  const { finalJobId } = await context.params
  const revision = Number(new URL(request.url).searchParams.get('revision'))
  if (!isUuid(finalJobId) || !Number.isSafeInteger(revision) || revision < 1) {
    return noStoreJson({ error: 'Select the published revision' }, { status: 400 })
  }
  try {
    const { choices } = await correctionChoices(finalJobId, revision)
    return noStoreJson({ choices })
  } catch (error) {
    return correctionError(error)
  }
}

export async function POST(request: Request, context: { params: Promise<{ finalJobId: string }> }) {
  const admin = await requireAdminCustomer()
  if (!admin) return noStoreJson({ error: 'Admin access required' }, { status: 403 })
  const { finalJobId } = await context.params
  const body = await request.json().catch(() => null)
  if (!Number.isSafeInteger(body?.revision) || body.revision < 1) {
    return noStoreJson({ error: 'Select the published revision' }, { status: 400 })
  }
  if (!isUuid(finalJobId) || (body.itemId !== undefined && !isUuid(body.itemId))) {
    return noStoreJson({ error: 'Select a book' }, { status: 400 })
  }
  const cleanup = await supabaseAdmin.rpc('retire_unpublished_checkout', {
    p_source: finalJobId, p_item: body.itemId ?? null,
  })
  if (cleanup.error) return correctionError(cleanup.error)
  if (body.itemId !== undefined) {
    try {
      const draftId = await openIndependentProof(finalJobId.toLowerCase(), body.revision, body.itemId.toLowerCase(), admin.customer_id)
      return noStoreJson({ ok: true, draftId })
    } catch (error) {
      return correctionError(error)
    }
  }
  const { error } = await supabaseAdmin.rpc('reopen_final_proof', { p_job: finalJobId, p_revision: body.revision })
  return error ? noStoreJson({ error: error.message }, { status: error.code === 'PT409' ? 409 : 500 })
    : noStoreJson({ ok: true })
}
