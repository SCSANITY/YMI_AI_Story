import { randomUUID } from 'node:crypto'
import { requireAdminCustomer } from '@/lib/adminAuth'
import { noStoreJson } from '@/lib/http-response'
import { isGiftCreation, scopedSongPath } from '@/lib/gift-song'
import { proofEditRevision } from '@/lib/proof-edit-revision'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

type Context = { params: Promise<{ finalJobId: string }> }

async function songState(job: string) {
  const { data: book, error } = await supabaseAdmin
    .from('final_jobs')
    .select(
      'order_id,cart_item_id,proof_draft_open,proof_revision,proof_draft_sequence,released_at,print_released_at,creations:creations(customize_snapshot)',
    )
    .eq('final_job_id', job)
    .maybeSingle()
  if (error) throw new Error('Could not load the book')
  if (!book || !isGiftCreation(book.creations)) return null
  const purchase = await supabaseAdmin
    .from('book_song_purchases')
    .select('song_style,song_ideas,song_language')
    .eq('cart_item_id', book.cart_item_id)
    .eq('order_id', book.order_id)
    .maybeSingle()
  if (purchase.error || !purchase.data) throw new Error('Could not verify this book?s song entitlement')
  const revision = proofEditRevision(book)
  const draft = await supabaseAdmin
    .from('book_song_candidates')
    .select('storage_path')
    .eq('final_job_id', job)
    .eq('revision', revision)
    .maybeSingle()
  if (draft.error) throw new Error('Could not load the selected song')
  const published = book.released_at
    ? await supabaseAdmin
        .from('final_proof_releases')
        .select('output_assets')
        .eq('final_job_id', job)
        .eq('revision', book.proof_revision)
        .maybeSingle()
    : null
  if (published?.error) throw new Error('Could not load the published song')
  return {
    revision,
    brief: purchase.data,
    orderId: book.order_id,
    editable: !book.print_released_at && (!book.released_at || book.proof_draft_open),
    current: scopedSongPath(draft.data?.storage_path, book.order_id, job),
    published: scopedSongPath(published?.data?.output_assets?.gift_song_path, book.order_id, job),
  }
}

export async function GET(_request: Request, context: Context) {
  if (!(await requireAdminCustomer())) return noStoreJson({ error: 'Admin access required' }, { status: 403 })
  const { finalJobId } = await context.params
  const state = await songState(finalJobId)
  if (!state) return noStoreJson({ error: 'Gift book not found' }, { status: 404 })
  const path = state.current ?? state.published
  const signed = path ? await supabaseAdmin.storage.from('raw-private').createSignedUrl(path, 3600) : null
  if (signed?.error) return noStoreJson({ error: 'Could not open the song' }, { status: 503 })
  return noStoreJson({ ...state, audio: signed?.data?.signedUrl ?? null })
}

export async function POST(request: Request, context: Context) {
  const actor = await requireAdminCustomer()
  if (!actor) return noStoreJson({ error: 'Admin access required' }, { status: 403 })
  const { finalJobId } = await context.params
  const body = await request.json().catch(() => null)
  const state = await songState(finalJobId)
  if (!state?.editable || state.revision !== body?.revision || state.current !== body?.previous)
    return noStoreJson({ error: 'This proof changed. Reload the song before continuing.' }, { status: 409 })
  const bucket = supabaseAdmin.storage.from('raw-private')
  if (body.action === 'upload') {
    const path = `orders/${state.orderId}/final/books/${finalJobId}/song/${state.revision}/${randomUUID()}.mp3`
    const url = await bucket.createSignedUploadUrl(path, { upsert: false })
    return url.error
      ? noStoreJson({ error: 'Could not start song upload' }, { status: 503 })
      : noStoreJson({ path, token: url.data.token })
  }
  const path =
    body.action === 'keep'
      ? state.published
      : body.action === 'select'
        ? scopedSongPath(body.path, state.orderId, finalJobId)
        : null
  if (!path) return noStoreJson({ error: 'Select a finished MP3 for this revision' }, { status: 400 })
  const info = await bucket.info(path)
  if (info.error || !info.data?.size || info.data.contentType !== 'audio/mpeg')
    return noStoreJson({ error: 'Could not verify the uploaded MP3' }, { status: 409 })
  const result = await supabaseAdmin.rpc('select_book_song_candidate', {
    p_job: finalJobId,
    p_revision: state.revision,
    p_path: path,
    p_previous: state.current,
    p_actor: actor.customer_id,
  })
  return result.error
    ? noStoreJson({ error: result.error.message }, { status: result.error.code === 'PT409' ? 409 : 500 })
    : noStoreJson({ ok: true })
}
