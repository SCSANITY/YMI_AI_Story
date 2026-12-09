import { Suspense } from 'react'
import { ReportLink } from '@/components/admin/analytics/ReportLink'
import type { Period } from '@/lib/admin-operational-analytics'
import type { AudienceRangeDays } from '@/lib/admin-audience-analytics'
import { redirect } from 'next/navigation'
import { Globe, LayoutDashboard, BookOpen, Users } from 'lucide-react'
import {
  loadCustomers,
  loadProduction,
} from '@/lib/admin-operational-analytics-reports'
import { normalizeAdminOrderPage } from '@/lib/admin-orders'
import { CustomersPanel } from '@/components/admin/analytics/Customers'
import { ProductionPanel } from '@/components/admin/analytics/Production'
import { requireAdminCustomer } from '@/lib/adminAuth'
import { AdminPageHeader } from '@/components/admin/AdminUi'
import { normalizeAudienceRange } from '@/lib/admin-audience-analytics'
import { loadAudienceAnalytics } from '@/lib/admin-audience-analytics-server'
import { loadOverview } from '@/lib/admin-operational-analytics-server'
import { AudiencePanel } from '@/components/admin/analytics/Audience'
import { StoryReport } from '@/components/admin/analytics/StoryReport'
import OverviewPanel from '@/components/admin/analytics/Overview'
import './studio.css'
import './reports.css'
import './customers.css'
import {
  LocalPeriod,
  TabLink,
} from '@/components/admin/analytics/ReportControls'

type Params = Record<string, string | string[] | undefined>
export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Params>
}) {
  if (!(await requireAdminCustomer())) redirect('/admin/login')
  const params = await searchParams
  const audience =
    params.view === 'audience' || (!params.view && params.days !== undefined)
  const days = normalizeAudienceRange(params.days)
  const period = params.period === '30' ? 30 : params.period === '7' ? 7 : 1
  const active = audience
    ? 'audience'
    : params.view === 'production' || params.view === 'customers'
      ? params.view
      : 'overview'
  const queue =
    params.queue === 'print' || params.queue === 'pdf'
      ? params.queue
      : undefined
  const href = (view: string, p: number = period, d: number = days) =>
    '/admin/analytics?view=' + view + '&period=' + p + '&days=' + d
  const page = Math.min(normalizeAdminOrderPage(params.page), 100000)
  return (
    <div className="aa-studio">
      <div className="sr-only">
        <AdminPageHeader eyebrow="Workspace" title="Analytics" />
      </div>
      <nav className="aa-toolbar" aria-label="Analytics controls">
        <div className="aa-tabs">
          {[
            ['Overview', 'overview', LayoutDashboard],
            ['Production', 'production', BookOpen],
            ['Customers', 'customers', Users],
            ['Audience', 'audience', Globe],
          ].map(([label, view, Icon]) => {
            const TabIcon = Icon as typeof Globe
            return (
              <TabLink
                key={String(view)}
                href={href(String(view))}
                scroll={false}
                prefetch={false}
                aria-current={active === view ? 'page' : undefined}
              >
                <TabIcon size={15} />
                {String(label)}
              </TabLink>
            )
          })}
        </div>
        {active === 'customers' || active === 'production' ? (
          <LocalPeriod />
        ) : (
          <div className="aa-dates">
            <small>{audience ? 'UTC' : 'Hong Kong time'}</small>
            <div aria-label="Reporting period">
              {(audience ? [7, 30] : [1, 7, 30]).map((n) => (
                <ReportLink
                  key={n}
                  href={
                    audience
                      ? href('audience', period, n)
                      : href(active, n, days)
                  }
                  scroll={false}
                  prefetch={false}
                  aria-current={
                    (audience ? days : period) === n ? 'date' : undefined
                  }
                >
                  {n === 1 ? 'Today' : n + 'd'}
                </ReportLink>
              ))}
            </div>
          </div>
        )}
      </nav>
      <Suspense
        key={[active, period, days, queue, page].join('/')}
        fallback={
          <section className="aa-sheet aa-panel-loading" role="status">
            Loading report…
          </section>
        }
      >
        <ReportPanel
          active={active}
          period={period}
          days={days}
          queue={queue}
          page={page}
          retryHref={href(active)}
        />
      </Suspense>
    </div>
  )
}

async function ReportPanel({
  active,
  period,
  days,
  queue,
  page,
  retryHref,
}: {
  active: string
  period: Period
  days: AudienceRangeDays
  queue?: 'pdf' | 'print'
  page: number
  retryHref: string
}) {
  let panel
  if (active === 'audience') {
    const result = await loadAudienceAnalytics(days)
    panel =
      result.status === 'ready' ? (
        <AudiencePanel
          key={days}
          data={result.data}
          missing={result.unavailablePanels}
        />
      ) : (
        <section className="aa-notice" role="status">
          <h2>Audience analytics</h2>
          <p>
            {result.status === 'unconfigured'
              ? 'Analytics setup is incomplete. Configure the server-side Vercel Analytics credentials.'
              : result.message}
          </p>
        </section>
      )
  } else if (active === 'production' || active === 'customers') {
    if (active === 'production') {
      const data = await loadProduction().catch(() => null)
      if (data)
        panel = <ProductionPanel data={data} queue={queue} page={page} />
    } else {
      const data = await loadCustomers().catch(() => null)
      if (data) panel = <CustomersPanel data={data} />
    }
    if (!panel) {
      panel = (
        <section role="alert" className="aa-notice">
          <p>These records are temporarily unavailable.</p>
          <a href={retryHref}>Reload report</a>
        </section>
      )
    }
  } else {
    const data = await loadOverview(period).catch(() => null)
    panel = data ? (
      <>
        <OverviewPanel key={data.overview.until} data={data.overview} />
        <Suspense
          fallback={
            <p className="aa-sheet" role="status">
              Loading story performance...
            </p>
          }
        >
          <StoryReport
            cohort={data.cohort}
            until={data.overview.until}
            retryHref={retryHref}
          />
        </Suspense>
      </>
    ) : (
      <section className="aa-notice" role="alert">
        <h2>Studio overview</h2>
        <p>Operational records could not be loaded.</p>
        <a href={retryHref}>Reload overview</a>
      </section>
    )
  }
  return panel
}
