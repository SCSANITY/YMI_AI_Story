import { ReportLink } from './ReportLink'
import { ArrowUpRight, BookOpen, Printer } from 'lucide-react'
import type {
  loadProduction,
  Queue,
} from '@/lib/admin-operational-analytics-reports'
import { hkt, type Period } from '@/lib/admin-operational-analytics'

export function ProductionPanel({
  data,
  period,
  days,
  queue,
  page,
}: {
  data: Awaited<ReturnType<typeof loadProduction>>
  period: Period
  days: number
  queue: Queue
  page: number
}) {
  const href = (stage: Queue, p = 1) =>
    '/admin/analytics?view=production&period=' +
    period +
    '&days=' +
    days +
    '&queue=' +
    stage +
    '&page=' +
    p
  return (
    <section className="aa-report">
      <header className="aa-hero">
        <h2>
          Production <em>desk</em>
        </h2>
        <div className="aa-release-metrics">
          <div>
            <small>PDF revisions released</small>
            <strong>{data.pdfReleases}</strong>
          </div>
          <div>
            <small>Finals released to print</small>
            <strong>{data.printReleases}</strong>
          </div>
        </div>
      </header>
      <section className="aa-sheet">
        <header>
          <h2>Review queues</h2>
          <p>All open jobs · oldest first</p>
        </header>
        <nav className="aa-queue-options" aria-label="Production queue">
          <ReportLink
            prefetch={false}
            scroll={false}
            aria-current={queue === 'pdf' ? 'page' : undefined}
            href={href('pdf')}
          >
            <BookOpen size={16} /> PDF review <b>{data.pdfQueue}</b>
          </ReportLink>
          <ReportLink
            prefetch={false}
            scroll={false}
            aria-current={queue === 'print' ? 'page' : undefined}
            href={href('print')}
          >
            <Printer size={16} /> Awaiting print <b>{data.printQueue}</b>
          </ReportLink>
        </nav>
        {data.rows.length === 0 ? (
          <p>No jobs on this page.</p>
        ) : (
          data.rows.map((job) => (
            <ReportLink
              className="aa-record"
              key={job.final_job_id}
              prefetch={false}
              href={
                '/admin/finals?job=' + job.final_job_id + '&version=' + queue
              }
            >
              <span>
                <b>{job.template_id}</b>
                <small>
                  Final #{job.final_job_id.slice(-8).toUpperCase()} ·{' '}
                  {job.pdf_only ? 'PDF only' : 'Physical book'} ·{' '}
                  {job.approved_pages ?? 0}/{job.total_pages ?? 0} pages
                  approved
                </small>
              </span>
              <span>
                <small>Created {hkt(job.created_at)}</small>
                <ArrowUpRight size={16} />
              </span>
            </ReportLink>
          ))
        )}
        <nav className="aa-report-pager" aria-label="Queue pages">
          {page > 1 && (
            <ReportLink href={href(queue, page - 1)}>Previous</ReportLink>
          )}
          <span>Page {page}</span>
          {data.more && (
            <ReportLink href={href(queue, page + 1)}>Next</ReportLink>
          )}
        </nav>
      </section>
    </section>
  )
}
