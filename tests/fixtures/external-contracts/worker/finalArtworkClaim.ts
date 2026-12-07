import type { SupabaseClient } from '@supabase/supabase-js'
import { buildPurchasedPreviewArtworkManifest } from './bookPageContract'
import { preparePurchasedPreviewArtwork, type PurchasedPreviewArtworkPorts } from './finalArtworkBook'
import { bindPurchasedCoverSlot } from './finalArtworkCover'
import type { ArtworkCheckpoint } from './finalArtworkFacePage'
import type { bindFinalArtworkStorage } from './finalArtworkStorage'

type IO = ReturnType<typeof bindFinalArtworkStorage>
type Source = Parameters<typeof bindFinalArtworkStorage>[1]
type Page = ReturnType<typeof buildPurchasedPreviewArtworkManifest>[number]
export interface PurchasedArtworkJob {
  job_id: string
  job_type: 'final' | 'preview'
  claimed_by?: string | null
  claim_attempts?: number | null
  status: string
  template_id: string
  selected_book_type?: string | null
  input_snapshot: {
    interior_artwork?: 'final' | 'voice-final'
    source?: string; final_artwork_mode?: string; config_url?: string
    face_source_path?: string; purchased_preview?: Source['purchased_preview']
    gift_purchase?: Source['gift_purchase']
  } | null
  output_assets?: Record<string, unknown> | null
}

export function isPurchasedArtworkMode(mode: unknown) {
  return mode === 'purchased_preview_v1' || mode === 'book_song_v1'
}

export async function runPurchasedArtworkClaim(job: PurchasedArtworkJob, workerId: string, ports: {
  client: Pick<SupabaseClient, 'rpc'>
  loadConfig(templateId: string, locator: string): Promise<unknown>
  openStorage(source: Source): IO
  reviewPageIndices(jobId: string): Promise<number[]>
  assertActive(): Promise<void>
  render(page: Page, io: IO): Promise<Buffer>
}) {
  const input = job.input_snapshot
  const isGift = input?.final_artwork_mode === 'book_song_v1'
  // Older jobs predate variant-aware production and must finish with their original materials.
  const interiors = input?.interior_artwork
  if (interiors !== undefined && interiors !== (!isGift && job.selected_book_type === 'Signature Voice' ? 'voice-final' : 'final')) {
    throw new Error('Final interior artwork does not match the purchased edition')
  }
  if (job.job_type !== 'final' || job.status !== 'running' || job.claimed_by !== workerId ||
      typeof job.claim_attempts !== 'number' || !Number.isInteger(job.claim_attempts) || job.claim_attempts < 1 || !workerId ||
      !input || !isPurchasedArtworkMode(input.final_artwork_mode) || !input.config_url || !input.face_source_path ||
      (isGift ? input.source !== 'christmas-gift' || !!input.purchased_preview || !input.gift_purchase ||
        !['Christmasboy_story','Christmasgirl_story'].includes(job.template_id)
        : input.source === 'christmas-gift' || !!input.gift_purchase || !input.purchased_preview?.job_id)) {
    throw new Error('Invalid purchased artwork claim')
  }
  await ports.assertActive()
  const config = await ports.loadConfig(job.template_id, input.config_url)
  const coverSource = isGift ? 'gift_cover_edit' : 'purchased_preview_cover'
  const pages = buildPurchasedPreviewArtworkManifest(config, coverSource)
  const frozen = job.output_assets
  const formalIndices = new Set(await ports.reviewPageIndices(job.job_id))
  if (frozen?.schema_version !== 3 || frozen.asset_layout !== 'single-page' ||
      !Array.isArray(frozen.pages) || frozen.pages.length !== pages.length || formalIndices.size !== pages.length) {
    throw new Error('Incomplete Final artwork page map')
  }
  const fields = ['page_index','output_order','role','spread_index','side','page_number','template_image','enable_face_swap'] as const
  for (const page of pages) {
    const saved = frozen.pages.find(entry => entry?.page_index === page.page_index)
    if (!formalIndices.has(page.page_index) || !saved || fields.some(field => saved[field] !== page[field])) {
      throw new Error('Purchased artwork page map changed')
    }
  }
  const io = ports.openStorage({ jobId: job.job_id, templateId: job.template_id,
    interiors,
    face_source_path: input.face_source_path, ...(isGift
      ? { gift_purchase: input.gift_purchase! } : { purchased_preview: input.purchased_preview! }) })
  const claim = { jobId: job.job_id, workerId, claimAttempts: job.claim_attempts }
  const bindCover = bindPurchasedCoverSlot(ports.client, claim, io.copyKey)
  const identity = { p_job: job.job_id, p_worker: workerId, p_claim: job.claim_attempts }
  let deferredCover: Page | undefined
  const attachCoverIfEmpty: PurchasedPreviewArtworkPorts['attachCoverIfEmpty'] = async page => {
    try { await bindCover(page) }
    catch (error) {
      if ((error as { code?: string })?.code !== '55P03') throw error
      deferredCover = page
    }
  }
  const results = await preparePurchasedPreviewArtwork(config, {
    ...io, assertActive: ports.assertActive, attachCoverIfEmpty,
    facePage: page => ({
      ...io.faceAttempt(page), assertActive: ports.assertActive, render: () => ports.render(page, io),
      checkpoint: async (action, attempt, digest, size) => {
        const { data, error, status } = await ports.client.rpc('checkpoint_final_artwork_face', {
          ...identity, p_page: page.page_index, p_action: action, p_attempt: attempt ?? null,
          p_digest: digest ?? null, p_bytes: size ?? null,
        })
        if (error) throw Object.assign(error, { status })
        return data as ArtworkCheckpoint
      },
    }),
  }, coverSource)
  await ports.assertActive()
  if (deferredCover) {
    try { await bindCover(deferredCover) }
    catch (error) {
      if ((error as { code?: string })?.code === '55P03') return 'await_reclaim' as const
      throw error
    }
  }
  const { data, error, status } = await ports.client.rpc('finish_purchased_artwork', {
    ...identity, p_results: results.map(({ page, state }) => ({ page_index: page.page_index, state })),
  })
  if (error?.code === '55P03') return 'await_reclaim' as const
  if (error) throw Object.assign(error, { status })
  if (data !== 'manual_pending') throw new Error('Unknown artwork handoff result')
  return 'manual_pending' as const
}
