'use client'
import React, { useState, useEffect } from 'react'
import {
  Users,
  UserPlus,
  Globe2,
  ScanFace,
  MousePointer2,
  Search,
  ChevronRight,
} from 'lucide-react'
import { readDirectory } from '@/app/admin/(protected)/analytics/actions'
import type {
  loadCustomers,
  DirectoryGroup,
} from '@/lib/admin-operational-analytics-reports'
import {
  hkt,
  reportingStart,
  type Period,
} from '@/lib/admin-operational-analytics'
import { Drawer, type Screen } from './Overview'
import { Avatar, IdentityKey, type Directory } from './Identity'
import {
  Remote,
  Pager,
  useReportPeriod,
  reportDates,
  type RequestCache,
} from './ReportControls'
type Report = Awaited<ReturnType<typeof loadCustomers>>
type Open = (screen: Extract<Screen, { group: DirectoryGroup }>) => void
const day = 86400000
const date = (t: number) => hkt(new Date(t).toISOString(), false)
function Heat({
  days,
  start,
  hours,
  open,
}: {
  days: Period
  start: number
  hours: Report['hours']
  open: Open
}) {
  const [tip, set] = useState<number | null>(null)
  const cols = days === 1 ? 12 : days,
    rows = days === 1 ? 2 : 6
  const end = start + (days - 1) * day
  const bins = Array<number>(cols * rows).fill(0)
  for (const [hour, n] of hours) {
    const col = Math.floor((Date.parse(hour.slice(0, 10)) - start) / day)
    if (col < 0 || col >= days) continue
    const h = Number(hour.slice(-2))
    bins[days === 1 ? h : Math.floor(h / 4) * cols + col] += n
  }
  const peak = Math.max(1, ...bins)
  return (
    <section className="panel heat">
      <div className="between">
        <h2>New registrations</h2>
        <div className="scale">
          Low
          {[0, 1, 2, 3].map((i) => (
            <i key={i} data-level={i} />
          ))}
          High
        </div>
      </div>
      <p>
        {days === 1
          ? 'Hourly sign-ups'
          : date(start) + ' – ' + date(end) + ' · 4-hour intervals'}{' '}
        · HKT
      </p>
      <div className="matrix" style={{ '--cols': cols } as React.CSSProperties}>
        {bins.map((b, i) => {
          const col = i % cols,
            row = Math.floor(i / cols),
            h = days === 1 ? i : row * 4
          const label =
            date(start + (days === 1 ? 0 : col * day)) +
            ' · ' +
            String(h).padStart(2, '0') +
            ':00–' +
            String(h + (days === 1 ? 1 : 4)).padStart(2, '0') +
            ':00'
          return (
            <React.Fragment key={i}>
              {!col && (
                <small>
                  {days === 1
                    ? row
                      ? 'PM'
                      : 'AM'
                    : String(h).padStart(2, '0') + ':00'}
                </small>
              )}
              <button
                aria-label={label + ' · ' + b + ' registrations'}
                data-level={Math.ceil((3 * b) / peak)}
                onFocus={() => set(i)}
                onBlur={() => set(null)}
                onMouseEnter={() => set(i)}
                onMouseLeave={() => set(null)}
                onClick={() =>
                  open({
                    title: 'New registrations',
                    subtitle: label,
                    page: 1,
                    group: 'slot',
                    slot: new Date(
                      start + (days === 1 ? 0 : col * day) + (h - 8) * 3600000,
                    ).toISOString(),
                  })
                }
              >
                {tip === i && (
                  <span
                    style={{
                      left:
                        col < cols * 0.35
                          ? '0'
                          : col >= cols * 0.65
                            ? 'auto'
                            : '50%',
                      right: col >= cols * 0.65 ? '0' : 'auto',
                      transform:
                        col < cols * 0.35 || col >= cols * 0.65
                          ? 'none'
                          : 'translateX(-50%)',
                    }}
                  >
                    {label}
                    <br />
                    <b>
                      {b} {b === 1 ? 'registration' : 'registrations'}
                    </b>
                  </span>
                )}
              </button>
            </React.Fragment>
          )
        })}
        <small />
        {bins.slice(0, cols).map((_, i) => (
          <small key={i}>
            {days === 1
              ? i || 12
              : days === 7
                ? date(start + i * day)
                : [0, 6, 12, 18, 24, 29].includes(i)
                  ? date(start + i * day)
                  : ''}
          </small>
        ))}
      </div>
      <div className="hint">
        <MousePointer2 />
        Select a time slot to see who joined.
      </div>
    </section>
  )
}
function Mix({
  mix,
  open,
}: {
  mix: Report['periods'][Period]['mix']
  open: Open
}) {
  const groups = ['customer', 'anon'].map(
    (kind) =>
      mix.find((g) => g.kind === kind) ?? { people: 0, jobs: 0, paid: 0 },
  )
  const total = groups[0].people + groups[1].people
  const rate = total ? Math.round((groups[0].people / total) * 100) : 0
  return (
    <section className="panel mix">
      <h2>Customer mix</h2>
      <p>Distinct accounts and sessions with previews</p>
      <div className="mixbody">
        <div
          className="mix-ring"
          style={
            {
              '--split': rate + '%',
              background: total ? undefined : '#67534c',
            } as React.CSSProperties
          }
        >
          <div>
            <strong>{total}</strong>
            <small>Previewers</small>
          </div>
        </div>
        <div className="legend">
          {groups.map((g, i) => (
            <button
              key={i}
              onClick={() =>
                open({
                  title: i ? 'Guest previewers' : 'Customer previewers',
                  page: 1,
                  group: i ? 'guestsMix' : 'membersMix',
                  subtitle: 'With previews in period',
                })
              }
            >
              <span>
                <i />
                {i ? 'Guests' : 'Customers'}
              </span>
              <b>{i && total ? 100 - rate : rate}%</b>
              <ChevronRight />
            </button>
          ))}
        </div>
      </div>
      <div className="mixfoot">
        {groups.map((g, i) => (
          <div key={i}>
            <b>{g.people}</b> {i ? 'guests' : 'customers'}
            <small>
              {g.jobs} previews · {g.paid} converted
            </small>
          </div>
        ))}
      </div>
    </section>
  )
}
export function CustomersPanel({ data }: { data: Report }) {
  const days = useReportPeriod()
  return <Insights key={data.asOf + days} data={data} days={days} />
}
function Insights({ data, days }: { data: Report; days: Period }) {
  const [stack, setStack] = useState<Screen[]>([])
  const open: Open = (s) => setStack([s])
  const dates = reportDates(data.asOf, days)
  const start = Date.parse(dates[0])
  const signups = data.hours.reduce(
    (sum, [hour, n]) => sum + (hour.slice(0, 10) >= dates[0] ? n : 0),
    0,
  )
  const { active, fresh, mix } = data.periods[days]
  const stats = [
    [Users, 'Registered customers', data.members, 'All time', 'members'],
    [UserPlus, 'New registrations', signups, 'In selected period', 'new'],
    [Globe2, 'Active guests', active, 'Sessions last seen in period', 'active'],
    [ScanFace, 'New guests', fresh, 'Sessions created in period', 'fresh'],
  ] as const
  return (
    <section className="aa-report">
      <header className="aa-hero">
        <h2>
          Customer <em>insights</em>
        </h2>
        <p>
          {date(start)} – {hkt(data.asOf, false)} · HKT
        </p>
      </header>
      <div className="aa-insights">
        <section className="panel stats">
          {stats.map(([Icon, title, count, subtitle, group]) => (
            <button
              key={group}
              onClick={() => open({ group, title, subtitle, page: 1 })}
            >
              <span>
                <Icon />
                {title}
              </span>
              <strong>{count}</strong>
              <small>{subtitle}</small>
            </button>
          ))}
        </section>
        <div className="reports">
          <Heat days={days} hours={data.hours} start={start} open={open} />
          <Mix mix={mix} open={open} />
        </div>
        <DirectoryPanel data={data} open={open} />
      </div>
      {stack.length > 0 && (
        <Drawer
          stack={stack}
          setStack={setStack}
          data={{
            period: days,
            start: reportingStart(days, new Date(data.asOf)).toISOString(),
            until: data.asOf,
          }}
        />
      )}
    </section>
  )
}
function DirectoryPanel({ data, open }: { data: Report; open: Open }) {
  const [cache] = useState<RequestCache>(() => new Map())
  const [group, choose] = useState<DirectoryGroup>('all')
  const [query, search] = useState('')
  const [term, apply] = useState('')
  const [page, go] = useState(1)
  useEffect(() => {
    const timer = setTimeout(() => {
      apply(query.trim().replace(/^(guest|customer)\s*·\s*/i, ''))
      go(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [query])
  const id = JSON.stringify([group, term, page])
  const render = ({ rows, total, more }: Directory) => (
    <>
      <p>All time · {total} {total === 1 ? 'record' : 'records'}</p>
      <div className="record headings">
        <span>Identity</span>
        <span>Identity ID</span>
        <span>Previews</span>
        <span>In cart</span>
        <span>Paid orders</span>
        <span>Last activity · HKT</span>
      </div>
      {rows.map((p) => (
        <div key={p.token} className="record">
          <button
            className="mainrow"
            onClick={() =>
              open({
                group: 'detail',
                token: p.token,
                page: 1,
                title: p.kind + ' details',
              })
            }
          >
            <Avatar person={p} />
            <span>
              <b>{p.name}</b>
              <small>{p.email || 'Anonymous session'}</small>
            </span>
          </button>
          <IdentityKey p={p} />
          <span>{p.previews}</span>
          <span>{p.cart}</span>
          <span>{p.paid}</span>
          <button
            onClick={() =>
              open({
                group: 'detail',
                token: p.token,
                page: 1,
                title: p.kind + ' details',
              })
            }
          >
            {hkt(p.activity)}
            <ChevronRight />
          </button>
        </div>
      ))}
      {!rows.length && <p>No matching identities. Try All or another ID.</p>}
      {(page > 1 || more) && <Pager page={page} more={more} onPage={go} />}
    </>
  )
  return (
    <section className="panel directory">
      <div className="between">
        <h2>Customer directory</h2>
        <div className="tabs">
          {(['all', 'members', 'guests'] as const).map((f, i) => (
            <button
              key={f}
              aria-pressed={group === f}
              onClick={() => {
                choose(f)
                go(1)
              }}
            >
              {['All', 'Customers', 'Guests'][i]}
            </button>
          ))}
        </div>
        <label>
          <Search />
          <input
            type="search"
            aria-label="Search by ID, name or email"
            maxLength={100}
            placeholder="Search by ID, name or email"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      </div>
      {group === 'all' && !term && page === 1 ? (
        render(data.initial)
      ) : (
        <Remote
          key={id}
          id={id}
          cache={cache}
          read={() =>
            readDirectory({
              group,
              page,
              query: term,
              until: data.asOf,
              days: 1,
            })
          }
        >
          {render}
        </Remote>
      )}
    </section>
  )
}
