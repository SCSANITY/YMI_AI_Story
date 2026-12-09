import 'server-only'

import { isIP } from 'node:net'
import { supabaseAdmin as db } from '@/lib/supabaseAdmin'
import { previewHistory } from './admin-operational-analytics-server'
import type { Period } from './admin-operational-analytics'
export type Queue = 'pdf' | 'print'
const pageSize = 20

// These predicates match the PDF review and print pending queues in Final Review.
function queueQuery(queue: Queue, head = false) {
  const query = db
    .from('final_jobs')
    .select(
      'final_job_id,template_id,created_at,approved_pages,total_pages,pdf_only',
      head ? { count: 'exact', head: true } : {},
    )
  if (queue === 'pdf')
    return query.or(
      'proof_draft_open.eq.true,review_status.is.null,review_status.neq.released',
    )
  return query
    .eq('pdf_only', false)
    .eq('proof_draft_open', false)
    .eq('review_status', 'released')
    .or('print_status.is.null,print_status.neq.released')
}

export async function loadProduction() {
  const [pdf, print, activity] = await Promise.all([
    queueQuery('pdf', true),
    queueQuery('print', true),
    db.rpc('analytics_release_days'),
  ])
  if (
    pdf.error ||
    print.error ||
    activity.error ||
    pdf.count === null ||
    print.count === null
  )
    throw new Error('Production report unavailable')
  return {
    pdf: pdf.count,
    print: print.count,
    activity: activity.data as { day: string; pdf: number; print: number }[],
    asOf: new Date().toISOString(),
  }
}

export async function readQueue(queue: Queue, page: number) {
  const offset = (page - 1) * pageSize
  const result = await queueQuery(queue)
    .order('created_at')
    .order('final_job_id')
    .range(offset, offset + pageSize)
  if (result.error) throw new Error('Queue unavailable')
  return {
    rows: result.data.slice(0, pageSize),
    more: result.data.length > pageSize,
  }
}

function maskedIP(raw: string | null) {
  if (!raw) return null
  if (isIP(raw) === 4) return raw.split('.').slice(0, 3).join('.') + '.×'
  if (isIP(raw) === 6 && !raw.includes('%')) {
    const groups = new URL('http://[' + raw + ']/').hostname
      .slice(1, -1)
      .split('::')
    const left = groups[0] ? groups[0].split(':') : []
    const right = groups[1] ? groups[1].split(':') : []
    return (
      [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]
        .slice(0, 3)
        .join(':') + '::/48'
    )
  }
  return null
}

export type DirectoryGroup =
  | 'all'
  | 'members'
  | 'guests'
  | 'new'
  | 'active'
  | 'fresh'
  | 'slot'
  | 'membersMix'
  | 'guestsMix'
  | 'detail'
export type DirectoryRequest = {
  until: string
  days: Period
  group: DirectoryGroup
  page: number
  query?: string
  slot?: string
  token?: string
}
type Person = {
  kind: 'Customer' | 'Guest'
  token: string
  name: string | null
  avatar: string | null
  email: string | null
  ip?: string | null
  first_seen: string
  seen: string
  activity: string
  last_payment: string | null
  previews: number
  paid: number
  cart: number
  jobs?: string[]
  orders?: {
    order_id: string
    display_id: string | null
    created_at: string
    order_status: string
    paid_at: string | null
  }[]
}
type Summary = {
  members: number
  hours: [string, number][]
  periods: Record<
    Period,
    {
      active: number
      fresh: number
      mix: {
        kind: 'customer' | 'anon'
        people: number
        jobs: number
        paid: number
      }[]
    }
  >
}
export async function directoryPage({
  until,
  days,
  group,
  page,
  query = '',
  slot,
  token,
}: DirectoryRequest) {
  const { data, error } = await db.rpc('analytics_identities', {
    p_until: until,
    p_days: days,
    p_group: group,
    p_page: page,
    p_query: query,
    p_slot: slot ?? null,
    p_key: token ?? null,
  })
  if (error || !data) throw new Error('Directory unavailable')
  const { rows, total } = data as { rows: Person[]; total: number }
  const paths = [
    ...new Set(
      rows
        .map((r) => r.avatar)
        .filter((p): p is string => !!p && p.startsWith('user-assets/')),
    ),
  ]
  const [signed, history] = await Promise.all([
    paths.length
      ? db.storage
          .from('raw-private')
          .createSignedUrls(paths, 600)
          .catch(() => null)
      : null,
    previewHistory(rows[0]?.jobs?.slice(0, pageSize) ?? []),
  ])
  const urls = new Map(signed?.data?.map((s) => [s.path, s.signedUrl]))
  return {
    total,
    history,
    more:
      group === 'detail'
        ? Math.max(rows[0]?.jobs?.length ?? 0, rows[0]?.orders?.length ?? 0) >
          pageSize
        : page * pageSize < total,
    rows: rows.map((person) => ({
      kind: person.kind,
      token: person.token,
      email: person.email,
      first_seen: person.first_seen,
      seen: person.seen,
      activity: person.activity,
      last_payment: person.last_payment,
      previews: person.previews,
      paid: person.paid,
      cart: person.cart,
      name: person.name || person.kind,
      ip: maskedIP(person.ip?.split('/')[0] ?? null),
      avatar: urls.get(person.avatar || '') || null,
      orders: person.orders?.slice(0, pageSize),
    })),
  }
}
export async function loadCustomers() {
  const asOf = new Date().toISOString()
  const [summary, initial] = await Promise.all([
    db.rpc('analytics_identity_summary', { p_until: asOf }),
    directoryPage({ until: asOf, days: 1, group: 'all', page: 1 }),
  ])
  if (summary.error || !summary.data)
    throw new Error('Customer report unavailable')
  return { asOf, initial, ...(summary.data as Summary) }
}
