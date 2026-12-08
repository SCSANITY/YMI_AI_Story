import 'server-only'
import { supabaseAdmin as db } from '@/lib/supabaseAdmin'
import {
  resolveSupabaseServiceCredential,
  supabaseServiceRequestHeaders,
} from '@/lib/supabase-service-credential'
import { reportingStart, type Period } from './admin-operational-analytics'
import { normalizeAdminOrderSearch } from './admin-orders'

export type Queue = 'pdf' | 'print'
const pageSize = 20

// These predicates match the PDF review and print pending queues in Final Review.
function queueQuery(queue: Queue, head = false) {
  const query = db
    .from('final_jobs')
    .select(
      'final_job_id,template_id,created_at,approved_pages,total_pages,pdf_only',
      { count: 'exact', head },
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

export async function loadProduction(
  period: Period,
  queue: Queue,
  page: number,
) {
  const end = new Date()
  const start = reportingStart(period, end).toISOString()
  const offset = (page - 1) * pageSize
  const [list, other, pdf, print] = await Promise.all([
    queueQuery(queue)
      .order('created_at')
      .order('final_job_id')
      .range(offset, offset + pageSize - 1),
    queueQuery(queue === 'pdf' ? 'print' : 'pdf', true),
    db
      .from('final_proof_releases')
      .select('final_job_id', { count: 'exact', head: true })
      .gte('released_at', start)
      .lte('released_at', end.toISOString()),
    db
      .from('final_jobs')
      .select('final_job_id', { count: 'exact', head: true })
      .eq('pdf_only', false)
      .gte('print_released_at', start)
      .lte('print_released_at', end.toISOString()),
  ])
  if ([list, other, pdf, print].some((r) => r.error || r.count === null))
    throw new Error('Production report unavailable')
  return {
    rows: list.data || [],
    pdfQueue: queue === 'pdf' ? list.count! : other.count!,
    printQueue: queue === 'print' ? list.count! : other.count!,
    pdfReleases: pdf.count!,
    printReleases: print.count!,
    more: offset + pageSize < list.count!,
  }
}

export async function listCustomers(search: string, page: number) {
  const normalized = normalizeAdminOrderSearch(search).replaceAll('_', '\\_')
  let query = db
    .from('customers')
    .select('customer_id,display_name,email')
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
    rows: (data || []).slice(0, pageSize).map((r) => ({
      id: String(r.customer_id),
      name: String(r.display_name || 'Customer'),
      emailHint: r.email
        ? String(r.email).replace(/^[^@]+/, (name) => name[0] + '•••')
        : null,
    })),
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
