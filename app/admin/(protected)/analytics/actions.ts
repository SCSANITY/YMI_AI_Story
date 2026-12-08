'use server'
import { requireAdminCustomer } from '@/lib/adminAuth'
import { isUuid } from '@/lib/validators'
import {
  listCustomers,
  readQueue,
  readRegistrations,
  readGuestSessions,
  readCustomerReport,
} from '@/lib/admin-operational-analytics-reports'
import {
  activityDetail,
  listActivity,
} from '@/lib/admin-operational-analytics-server'
import {
  metricKeys,
  reportingStart,
  type Metric,
  type Period,
  type RecordKind,
} from '@/lib/admin-operational-analytics'

export async function readActivity(kind: RecordKind, id: string) {
  if (!(await requireAdminCustomer())) throw new Error('Forbidden')
  if (!isUuid(id) || !['preview', 'order'].includes(kind))
    throw new Error('Invalid record')
  return activityDetail(kind, id)
}
function validPage(page: number) {
  return Number.isSafeInteger(page) && page > 0 && page <= 100000
}
export async function findCustomers(search: string, page: number) {
  if (!(await requireAdminCustomer())) throw new Error('Forbidden')
  if (typeof search !== 'string' || search.length > 100 || !validPage(page))
    throw new Error('Invalid search')
  return listCustomers(search, page)
}
export async function customerHistory(id: string, page: number) {
  if (!(await requireAdminCustomer())) throw new Error('Forbidden')
  if (!isUuid(id) || !validPage(page)) throw new Error('Invalid customer')
  return readCustomerReport(id, page)
}
export async function readList(
  metric: Metric,
  period: Period,
  until: string,
  page: number,
) {
  if (!(await requireAdminCustomer())) throw new Error('Forbidden')
  const end = new Date(until)
  if (
    !metricKeys.includes(metric) ||
    ![1, 7, 30].includes(period) ||
    !Number.isFinite(end.getTime()) ||
    end.getTime() > Date.now() ||
    !Number.isSafeInteger(page) ||
    page < 0 ||
    page > 100000
  )
    throw new Error('Invalid period')
  return listActivity(
    metric,
    reportingStart(period, end).toISOString(),
    end.toISOString(),
    page * 20,
    20,
  )
}
export async function productionQueue(queue: 'pdf' | 'print', page: number) {
  if (!(await requireAdminCustomer())) throw new Error('Forbidden')
  if (!['pdf', 'print'].includes(queue) || !validPage(page))
    throw new Error('Invalid queue')
  return readQueue(queue, page)
}
export async function registrationList(day: string | null, page: number) {
  if (!(await requireAdminCustomer())) throw new Error('Forbidden')
  if (
    (day !== null &&
      (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day))) ||
    !validPage(page)
  )
    throw new Error('Invalid date')
  return readRegistrations(day, page)
}
export async function guestSessions(until: string, page: number) {
  if (!(await requireAdminCustomer())) throw new Error('Forbidden')
  const asOf = Date.parse(until)
  if (
    !Number.isFinite(asOf) ||
    Math.abs(Date.now() - asOf) > 86400000 ||
    !validPage(page)
  )
    throw new Error('Refresh the report')
  return readGuestSessions(page, new Date(asOf).toISOString())
}
