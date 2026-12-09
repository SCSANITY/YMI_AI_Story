'use server'
import { requireAdminCustomer } from '@/lib/adminAuth'
import { isUuid } from '@/lib/validators'
import {
  directoryPage,
  type DirectoryRequest,
  readQueue,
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

export async function readDirectory(input: DirectoryRequest) {
  if (!(await requireAdminCustomer())) throw new Error('Forbidden')
  const { until, days, page, group, query = '', token, slot } = input
  if (
    !validPage(page) ||
    ![1, 7, 30].includes(days) ||
    ![
      'all',
      'members',
      'guests',
      'new',
      'active',
      'fresh',
      'slot',
      'membersMix',
      'guestsMix',
      'detail',
    ].includes(group) ||
    typeof query !== 'string' ||
    query.length > 100 ||
    typeof until !== 'string' ||
    !Number.isFinite(Date.parse(until)) ||
    Math.abs(Date.now() - Date.parse(until)) > 86400000 ||
    (group === 'detail' &&
      (typeof token !== 'string' || !/^[A-F0-9]{64}$/.test(token))) ||
    (group === 'slot' &&
      (typeof slot !== 'string' || !Number.isFinite(Date.parse(slot))))
  )
    throw new Error('Invalid directory request')
  return directoryPage({
    until: new Date(until).toISOString(),
    days,
    page,
    group,
    query,
    token: group === 'detail' ? token : undefined,
    slot: group === 'slot' ? new Date(slot!).toISOString() : undefined,
  })
}
