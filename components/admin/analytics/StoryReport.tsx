import 'server-only'
import { supabaseAdmin as db } from '@/lib/supabaseAdmin'
import type { StoryPreview } from '@/lib/admin-operational-analytics-server'
import { templateStorageUrl } from '@/lib/book-catalog'
import { StoryPerformance, type StoryStats } from './StoryPerformance'

// A frozen purchase wins even if the creation later points to a new photo.
async function paidJobs(ids: string[], until: string, legacy: boolean) {
  const relation = legacy ? 'creations' : 'final_preview_purchase_sources'
  const fields =
    'cart_item_id,orders!orders_checkout_id_fkey!inner(paid_at),' +
    relation +
    '!inner(preview_job_id)' +
    (legacy ? ',final_preview_purchase_sources(preview_job_id)' : '')
  const jobs: string[] = []
  for (let offset = 0; ; offset += 500) {
    let query = db
      .from('cart_items')
      .select(fields)
      .eq('status', 'ordered')
      .lte('orders.paid_at', until)
      .in(relation + '.preview_job_id', ids)
    if (legacy) query = query.is('final_preview_purchase_sources', null)
    const { data, error } = await query
      .order('cart_item_id')
      .range(offset, offset + 499)
    if (error || !data) throw new Error('Story attribution unavailable')
    for (const row of data as unknown as Record<
      string,
      { preview_job_id: string }
    >[])
      jobs.push(row[relation].preview_job_id)
    if (data.length < 500) return jobs
  }
}
export async function StoryReport({
  cohort,
  until,
  retryHref,
}: {
  cohort: StoryPreview[]
  until: string
  retryHref: string
}) {
  const paid = new Set<string>()
  try {
    for (let i = 0; i < cohort.length; i += 100) {
      const ids = cohort.slice(i, i + 100).map((job) => job.job_id)
      const matches = await Promise.all([
        paidJobs(ids, until, false),
        paidJobs(ids, until, true),
      ])
      for (const id of matches.flat()) paid.add(id)
    }
  } catch {
    return (
      <section role="alert" className="aa-notice">
        Story performance unavailable. <a href={retryHref}>Reload report</a>
      </section>
    )
  }
  const groups = new Map<string, StoryStats>()
  for (const job of cohort) {
    const id = job.template_id || 'Unknown story'
    const story = groups.get(id) ?? {
      id,
      title: job.templates?.name || id,
      cover: templateStorageUrl(job.templates?.cover_image_path),
      previews: 0,
      converted: 0,
    }
    story.previews++
    if (paid.has(job.job_id)) story.converted++
    groups.set(id, story)
  }
  return (
    <StoryPerformance
      stories={[...groups.values()].sort(
        (a, b) => b.previews - a.previews || a.id.localeCompare(b.id),
      )}
    />
  )
}
