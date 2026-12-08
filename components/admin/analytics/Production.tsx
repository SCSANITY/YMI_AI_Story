'use client'
import { useState } from 'react'
import { BookOpen, Printer, ChevronRight, ArrowUpRight } from 'lucide-react'
import { productionQueue } from '@/app/admin/(protected)/analytics/actions'
import type {
  loadProduction,
  Queue,
} from '@/lib/admin-operational-analytics-reports'
import { hkt } from '@/lib/admin-operational-analytics'
import { ReportLink } from './ReportLink'
import {
  DayChart,
  Pager,
  Remote,
  ReportDrawer,
  reportDates,
  useReportPeriod,
  type RequestCache,
} from './ReportControls'

export function ProductionPanel({
  data,
  queue,
  page,
}: {
  data: Awaited<ReturnType<typeof loadProduction>>
  queue?: Queue
  page: number
}) {
  const [screen, setScreen] = useState<
    { q: Queue; p: number } | { day: string } | null
  >(queue ? { q: queue, p: page } : null)
  const [cache] = useState<RequestCache>(() => new Map())
  const period = useReportPeriod(),
    dates = reportDates(data.asOf, period)
  const daily = (d: string) =>
    data.activity.find((a) => a.day === d) ?? { pdf: 0, print: 0 }
  const pdf = dates.map((d) => daily(d).pdf),
    print = dates.map((d) => daily(d).print)
  const total = data.pdf + data.print,
    percent = total ? Math.round((data.pdf / total) * 100) : 0
  return (
    <section className="aa-report">
      <header className="aa-hero">
        <h2>
          Production <em>desk</em>
        </h2>
        <p>Where books are waiting and how many have been released.</p>
      </header>
      <div className="aa-insight-grid">
        <section className="aa-sheet aa-workload">
          <h2>Open workload</h2>
          <small>Current snapshot · all open jobs</small>
          <p className="aa-stat">
            {total} <small>books in review queues</small>
          </p>
          <div className="aa-loadbar" aria-hidden="true">
            <i style={{ width: percent + '%' }} />
            <i style={{ width: (total ? 100 - percent : 0) + '%' }} />
          </div>
          <div className="aa-key">
            <span>PDF review · {percent}%</span>
            <span>Awaiting print · {total ? 100 - percent : 0}%</span>
          </div>
        </section>
        <section className="aa-sheet">
          <h2>Explore queues</h2>
          <small>Select a stage to inspect its books.</small>
          {(['pdf', 'print'] as const).map((q) => (
            <button
              className="aa-record aa-queue"
              key={q}
              onClick={() => setScreen({ q, p: 1 })}
            >
              {q === 'pdf' ? <BookOpen /> : <Printer />}
              <span>
                <b>{q === 'pdf' ? 'PDF review' : 'Awaiting print'}</b>
                <small>
                  {q === 'pdf'
                    ? 'Awaiting PDF release'
                    : 'PDF released · physical books'}
                </small>
              </span>
              <strong>{data[q]}</strong>
              <ChevronRight />
            </button>
          ))}
        </section>
      </div>
      <section className="aa-sheet">
        <header className="aa-chart-head">
          <h2>Release activity</h2>
          <div className="aa-key">
            <span>{pdf.reduce((a, b) => a + b, 0)} PDF revisions</span>
            <span>{print.reduce((a, b) => a + b, 0)} finals to print</span>
          </div>
        </header>
        <DayChart
          key={period}
          dates={dates}
          values={pdf}
          second={print}
          unit="PDF revisions"
          onPick={(i) => setScreen({ day: dates[i] })}
        />
      </section>
      {screen && (
        <ReportDrawer
          title={
            'day' in screen
              ? hkt(screen.day, false) + ' releases'
              : screen.q === 'pdf'
                ? 'PDF review'
                : 'Awaiting print'
          }
          onClose={() => setScreen(null)}
        >
          {'day' in screen ? (
            <dl className="aa-account-facts">
              <div>
                <dt>PDF revisions released</dt>
                <dd>{daily(screen.day).pdf}</dd>
              </div>
              <div>
                <dt>Finals released to print</dt>
                <dd>{daily(screen.day).print}</dd>
              </div>
            </dl>
          ) : (
            <Remote
              key={screen.q + screen.p}
              id={screen.q + screen.p}
              cache={cache}
              read={() => productionQueue(screen.q, screen.p)}
            >
              {(result) => (
                <>
                  <p className="aa-report-message">Oldest created first</p>
                  {result.rows.map((r) => (
                    <ReportLink
                      key={r.final_job_id}
                      prefetch={false}
                      className="aa-record"
                      href={
                        '/admin/finals?job=' +
                        r.final_job_id +
                        '&version=' +
                        screen.q
                      }
                    >
                      <span>
                        <b>{r.template_id}</b>
                        <small>
                          #{r.final_job_id.slice(-8).toUpperCase()} ·{' '}
                          {r.pdf_only ? 'PDF only' : 'Physical book'} ·{' '}
                          {r.approved_pages ?? 0}/{r.total_pages ?? 0} approved
                        </small>
                        <small>Created {hkt(r.created_at)}</small>
                      </span>
                      <ArrowUpRight size={16} />
                    </ReportLink>
                  ))}
                  {!result.rows.length && <p>No books in this queue.</p>}
                  <Pager
                    page={screen.p}
                    more={result.more}
                    onPage={(p) => setScreen({ ...screen, p })}
                  />
                </>
              )}
            </Remote>
          )}
        </ReportDrawer>
      )}
    </section>
  )
}
