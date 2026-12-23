import { normalizeAdminOrderPage, normalizeAdminOrderSearch } from '@/lib/admin-orders'
import { finalPurchasedEdition } from '@/lib/final-purchased-edition'
import { noStoreJson as jsonNoStore } from '@/lib/http-response'
import { requireAdminCustomer } from '@/lib/adminAuth'
import { bookPersonalisationLabel, resolveFinalJobDisplayTitle } from '@/lib/personalized-book-title'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { isUuid } from '@/lib/validators'
import { getFrozenFinalProductionMode } from '@/lib/final-production'

import { canEditGiftSong, giftSongAttention, isGiftCreation, scopedSongPath, type GiftSongAttention } from '@/lib/gift-song'
import { proofEditRevision } from '@/lib/proof-edit-revision'
import { PROOF_REVIEW_WAIT_MS } from '@/lib/proof-review-clock'
import { reviewStages } from '@/lib/final-review-queue'

const FINAL_JOB_SELECT = `
  final_job_id, upgrade_id,
  job_id,
  order_id,
  cart_item_id,
  creation_id,
  template_id,
  status,
  review_status,
  total_pages,
  approved_pages,
  proof_draft_sequence, proof_revision, proof_draft_open, release_mode,
  released_at,
  email_sent_at,
  pdf_only,
  print_status, purchase_print_stage,
  print_completed_pages,
  print_released_at,
  error_message,
  created_at,
  updated_at,
  orders:orders(display_id, email, order_status),
  purchased_line:cart_items!final_jobs_cart_item_id_fkey(order_id,creation_id,final_job_id,status,product_type,package_type,quantity),
  creations:creations(
    customize_snapshot,
    templates:templates(name)
  )
`

export async function GET(request: Request) {
  const admin = await requireAdminCustomer()
  if (!admin) {
    return jsonNoStore({ error: 'Admin access required' }, { status: 403 })
  }

  const params = new URL(request.url).searchParams
  const requestedJobId = params.get('jobId')
  if (requestedJobId && !isUuid(requestedJobId)) {
    return jsonNoStore({ error: 'Invalid final job id' }, { status: 400 })
  }

  const stage = params.get('stage') ?? 'active'
  if (!reviewStages.some(value => value === stage)) return jsonNoStore({ error: 'Invalid production stage' }, { status: 400 })
  const edition = params.get('edition')
  const search = normalizeAdminOrderSearch(params.get('search'))
  const page = normalizeAdminOrderPage(params.get('page'))
  const pageSize = 40
  const searchEmbed = search ? ',search_order:orders(),search_creation:creations(search_template:templates())' : ''
  // Voice includes a native purchase or a paid upgrade Final. Keep both eligible before pagination.
  const editionEmbed = edition === 'supreme' ? ',edition_line:cart_items!final_jobs_cart_item_id_fkey()'
    : edition ? ',edition_line:cart_items!final_jobs_cart_item_id_fkey!inner()' : ''
  // PostgREST cannot filter the nested relation aliases below on the SETOF RPC.
  const reviewQueue = () => supabaseAdmin.from('admin_archive_review_queue')
  // Empty aliases keep order search and the visible purchase details independent
  // of the lifecycle predicates. Apply these before the exact count and range.
  const lifecycleEmbed = stage === 'all' ? '' : ',ended:orders(),delivered:orders()'
  let query = reviewQueue().select(FINAL_JOB_SELECT + searchEmbed + editionEmbed + lifecycleEmbed, { count: 'exact' })
  if (stage !== 'all') {
    query = query.in('ended.order_status', ['cancelled', 'refunded']).is('ended', null)
      .eq('delivered.order_status', 'delivered')
    if (stage === 'delivered') {
      query = query.not('delivered', 'is', null).eq('pdf_only', false)
    } else {
      query = query.or('pdf_only.eq.true,delivered.is.null')
        .or('pdf_only.eq.true,purchase_print_stage.neq.unlinked,purchase_print_stage.is.null')
    }
  }
  if (edition) {
    if (!['digital', 'softcover', 'basic', 'supreme'].includes(edition)) return jsonNoStore({ error: 'Invalid book type' }, { status: 400 })
    query = query.eq('edition_line.product_type', edition === 'digital' ? 'ebook' : 'physical').eq('edition_line.package_type', edition).eq('edition_line.status', 'ordered')
    if (edition === 'supreme') query = query.or('upgrade_id.not.is.null,edition_line.not.is.null')
    if (edition === 'basic') query = query.is('upgrade_id', null)
  }
  if (stage === 'active') query = query.or(
    'proof_draft_open.eq.true,review_status.is.null,review_status.neq.released,and(pdf_only.eq.false,purchase_print_stage.eq.pending)'
  )
  if (stage === 'reply_check') query = query.eq('pdf_only',false).eq('proof_draft_open',false)
    .not('released_at','is',null).eq('purchase_print_stage','pending')
    .lte('email_sent_at',new Date(Date.now()-PROOF_REVIEW_WAIT_MS).toISOString())
  if (stage === 'pdf_review') query = query.or('proof_draft_open.eq.true,review_status.is.null,review_status.neq.released')
  if (stage === 'print_pending') query = query.eq('pdf_only',false).eq('proof_draft_open',false).eq('review_status','released').eq('purchase_print_stage','pending')
  if (stage === 'completed') query = query.eq('review_status','released').eq('proof_draft_open',false)
    .or('pdf_only.eq.true,purchase_print_stage.eq.released')
  if (search) {
    const pattern = `*${search}*`
    const childFields = ['childName', 'child_name', 'name'].flatMap(key => [
      `customize_snapshot->>${key}`, `customize_snapshot->textOverrides->>${key}`, `customize_snapshot->text_overrides->>${key}`,
    ])
    query = query.ilike('search_order.display_id', pattern)
      .ilike('search_creation.search_template.name', pattern)
      .or([...childFields.map(field => `${field}.ilike.${pattern}`), 'search_template.not.is.null'].join(','), { referencedTable: 'search_creation' })
      .or(`search_order.not.is.null,search_creation.not.is.null,template_id.ilike.${pattern}`)
  }
  const offset = (page - 1) * pageSize
  const ordered = query.order('updated_at', { ascending: false }).order('final_job_id', { ascending: false })
  const result = await ordered.range(offset, offset + pageSize - 1)
  // Other staff may have cleared the last page while this review was open.
  const resetPage = page > 1 && result.error?.code === 'PGRST103'
  const { data, error, count } = resetPage ? await ordered.range(0, pageSize - 1) : result

  if (error) {
    return jsonNoStore({ error: error.message || 'Failed to load final jobs' }, { status: 500 })
  }

  const focusedQuery = reviewQueue().select(FINAL_JOB_SELECT)
  const rows = (data ?? []) as unknown as NonNullable<Awaited<typeof focusedQuery>['data']>
  if (requestedJobId && !rows.some((row) => row.final_job_id === requestedJobId)) {
    const { data: focusedJob, error: focusedJobError } = await focusedQuery
      .eq('final_job_id', requestedJobId)
      .maybeSingle()
    if (focusedJobError) {
      return jsonNoStore({ error: focusedJobError.message }, { status: 500 })
    }
    if (focusedJob) rows.unshift(focusedJob)
  }

  if (!rows.length) return jsonNoStore({ finalJobs: [], total: count ?? 0, pageSize, page: resetPage ? 1 : page })
  const { data: linkedJobs, error: linkedJobsError } = await supabaseAdmin
    .from('jobs').select('job_id,input_snapshot').in('job_id', rows.map((row) => row.job_id))
  if (linkedJobsError) return jsonNoStore({ error: 'Failed to load Final production mode' }, { status: 500 })
  const modeByJobId = new Map((linkedJobs ?? []).map((job) => [job.job_id, getFrozenFinalProductionMode(job.input_snapshot)]))
  const openGiftBooks = rows.filter(row => isGiftCreation(row.creations) && canEditGiftSong(row))
  const songNotices = new Map<string, GiftSongAttention | null>()
  if (openGiftBooks.length) {
    // Each filter addresses one indexed (job, revision) pair per visible gift.
    const revisionFilter = (id: string, revision: number) => `and(final_job_id.eq.${id},revision.eq.${revision})`
    const released = openGiftBooks.filter(row => row.released_at)
    const [candidates, releases] = await Promise.all([
      supabaseAdmin.from('book_song_candidates').select('final_job_id,storage_path')
        .or(openGiftBooks.map(row => revisionFilter(row.final_job_id, proofEditRevision(row))).join(',')),
      released.length
        ? supabaseAdmin.from('final_proof_releases').select('final_job_id,song_path:output_assets->>gift_song_path')
          .or(released.map(row => revisionFilter(row.final_job_id, row.proof_revision)).join(','))
        : Promise.resolve({ data: [], error: null }),
    ])
    if (candidates.error || releases.error) {
      console.error('Could not read gift song queue state', candidates.error?.code ?? releases.error?.code)
    } else {
      const drafts = new Map((candidates.data ?? []).map(item => [item.final_job_id, item.storage_path]))
      const published = new Map((releases.data ?? []).map(item => [item.final_job_id, item.song_path]))
      for (const row of openGiftBooks) {
        const id = row.final_job_id
        songNotices.set(id, giftSongAttention({
          editable: true,
          current: scopedSongPath(drafts.get(id), row.order_id, id),
          published: scopedSongPath(published.get(id), row.order_id, id),
        }))
      }
    }
  }
  const finalJobs = rows.map((row) => {
    const { creations, purchased_line, ...summary } = row
    const edition = finalPurchasedEdition(row, purchased_line)
    const line = Array.isArray(purchased_line) ? purchased_line[0] : purchased_line
    return {
      ...summary,
      gift_song_attention: songNotices.get(row.final_job_id) ?? null,
      personalisation: bookPersonalisationLabel(creations),
      purchased_edition: edition,
      quantity: edition && Number.isSafeInteger(line?.quantity) && line.quantity > 0 ? line.quantity : undefined,
      production_mode: modeByJobId.get(row.job_id) ?? 'auto',
      display_title: resolveFinalJobDisplayTitle({ ...summary, creations }),
    }
  })

  return jsonNoStore({ finalJobs, total: count ?? 0, pageSize, page: resetPage ? 1 : page })
}
