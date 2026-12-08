import 'server-only'
import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { supabaseAdmin as db } from '@/lib/supabaseAdmin'
import {
  resolveSupabaseServiceCredential,
  supabaseServiceRequestHeaders,
} from '@/lib/supabase-service-credential'
import { reportingStart } from './admin-operational-analytics'
import { normalizeAdminOrderSearch } from './admin-orders'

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

type Member = {
  customer_id: string
  display_name: string | null
  avatar_storage_path: string | null
  registered_at?: string
}
async function membersWithAvatars(rows: Member[]) {
  const paths = [
    ...new Set(
      rows
        .map((r) => r.avatar_storage_path)
        .filter((p): p is string => !!p && p.startsWith('user-assets/')),
    ),
  ]
  const signed = paths.length
    ? await db.storage
        .from('raw-private')
        .createSignedUrls(paths, 600)
        .catch(() => ({ data: null }))
    : null
  const urls = new Map(signed?.data?.map((s) => [s.path, s.signedUrl]))
  return rows.map((r) => ({
    id: r.customer_id,
    name: r.display_name || 'Customer',
    avatar: urls.get(r.avatar_storage_path || '') || null,
    registered: r.registered_at || null,
  }))
}

export async function readRegistrations(
  day: string | null,
  page: number,
  limit = pageSize,
) {
  const { data, error } = await db.rpc('analytics_registration_members', {
    p_day: day,
    p_page: page,
  })
  if (error) throw new Error('Registrations unavailable')
  const rows = data as Member[]
  return {
    rows: await membersWithAvatars(rows.slice(0, limit)),
    more: rows.length > limit,
  }
}

export async function loadCustomers() {
  const end = new Date(),
    start = reportingStart(1, end).toISOString(),
    until = end.toISOString()
  const countSeen = db
    .from('anon_sessions')
    .select('last_seen_at', { count: 'exact' })
    .gte('last_seen_at', start)
    .lte('last_seen_at', until)
    .order('last_seen_at', { ascending: false })
    .limit(1)
  const countNew = db
    .from('anon_sessions')
    .select('created_at', { count: 'exact', head: true })
    .gte('created_at', start)
    .lte('created_at', until)
    .gte('last_seen_at', start)
    .lte('last_seen_at', until)
  const [registrations, latest, seen, fresh] = await Promise.all([
    db.rpc('analytics_registration_days'),
    readRegistrations(null, 1, 5).catch(() => null),
    countSeen,
    countNew,
  ])
  return {
    asOf: until,
    activity: registrations.error
      ? null
      : (registrations.data as { day: string; registrations: number }[]),
    latest: latest?.rows ?? null,
    guests:
      seen.error || fresh.error || seen.count === null || fresh.count === null
        ? null
        : {
            seen: seen.count,
            fresh: fresh.count,
            last: seen.data?.[0]?.last_seen_at as string | undefined,
          },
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

export async function readGuestSessions(page: number, until: string) {
  const offset = (page - 1) * pageSize
  const { data, error } = await db
    .from('anon_sessions')
    .select('anon_session_id,created_at,last_seen_at,ip_address')
    .gte('last_seen_at', reportingStart(1, new Date(until)).toISOString())
    .lte('last_seen_at', until)
    .order('last_seen_at', { ascending: false })
    .order('anon_session_id')
    .range(offset, offset + pageSize)
  if (error) throw new Error('Sessions unavailable')
  return {
    more: data.length > pageSize,
    rows: data.slice(0, pageSize).map((r) => ({
      label: createHash('sha256')
        .update('Guest/' + r.anon_session_id)
        .digest('hex')
        .slice(0, 8)
        .toUpperCase(),
      first: r.created_at as string,
      last: r.last_seen_at as string,
      ip: maskedIP(r.ip_address),
    })),
  }
}

export async function listCustomers(search: string, page: number) {
  const normalized = normalizeAdminOrderSearch(search).replaceAll('_', '\\_')
  let query = db
    .from('customers')
    .select('customer_id,display_name,email,avatar_storage_path')
    .not('auth_user_id', 'is', null)
  if (search.trim() && !normalized) return { rows: [], more: false }
  if (normalized)
    query = query.or(
      'display_name.ilike."*' +
        normalized +
        '*",email.ilike."*' +
        normalized +
        '*"',
    )
  const offset = (page - 1) * pageSize
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('customer_id')
    .range(offset, offset + pageSize)
  if (error) throw new Error('Directory unavailable')
  return {
    rows: (await membersWithAvatars((data || []).slice(0, pageSize))).map(
      (m, i) => ({
        ...m,
        emailHint: data[i].email
          ? String(data[i].email).replace(/^[^@]+/, (name) => name[0] + '•••')
          : null,
      }),
    ),
    more: (data?.length || 0) > pageSize,
  }
}

async function registeredAt(authId: string) {
  // The shared database client may be configured with a custom accessToken,
  // which disables its auth namespace. Use the same server credential policy.
  const endpoint =
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  const response = await fetch(
    new URL('/auth/v1/admin/users/' + encodeURIComponent(authId), endpoint),
    {
      headers: supabaseServiceRequestHeaders(
        resolveSupabaseServiceCredential(),
      ),
      cache: 'no-store',
    },
  )
  if (!response.ok) return null
  const user = await response.json()
  return user.id === authId &&
    typeof user.created_at === 'string' &&
    Number.isFinite(Date.parse(user.created_at))
    ? (user.created_at as string)
    : null
}

export async function readCustomerReport(id: string, page: number) {
  const account = await db
    .from('customers')
    .select('display_name,email,auth_user_id')
    .eq('customer_id', id)
    .not('auth_user_id', 'is', null)
    .single()
  if (account.error || !account.data?.auth_user_id)
    throw new Error('Account unavailable')
  const offset = (page - 1) * pageSize
  const [registered, payments, orders] = await Promise.all([
    registeredAt(account.data.auth_user_id).catch(() => null),
    db
      .from('orders')
      .select('paid_at', { count: 'exact' })
      .eq('customer_id', id)
      .not('paid_at', 'is', null)
      .order('paid_at', { ascending: false })
      .limit(1),
    db
      .from('orders')
      .select('order_id,display_id,created_at,order_status')
      .eq('customer_id', id)
      .order('created_at', { ascending: false })
      .order('order_id')
      .range(offset, offset + pageSize),
  ])
  if (payments.error || payments.count === null || orders.error)
    throw new Error('Customer orders unavailable')
  return {
    name: String(account.data.display_name || 'Customer'),
    email: account.data.email as string | null,
    registered,
    paidCount: payments.count,
    lastPurchase: (payments.data?.[0]?.paid_at as string) || null,
    orders: (orders.data || []).slice(0, pageSize),
    more: (orders.data?.length || 0) > pageSize,
  }
}
