'use client'
import { useState } from 'react'
import {
  Globe,
  UsersRound,
  ArrowUpRight,
  ChevronRight,
  Search,
} from 'lucide-react'
import {
  customerHistory,
  findCustomers,
  guestSessions,
  registrationList,
} from '@/app/admin/(protected)/analytics/actions'
import type { loadCustomers } from '@/lib/admin-operational-analytics-reports'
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

type Member = {
  id: string
  name: string
  avatar: string | null
  registered: string | null
  emailHint?: string | null
}
type Guest = Awaited<ReturnType<typeof guestSessions>>['rows'][number]
type Screen =
  | { type: 'members'; day: string | null; query: string; page: number }
  | { type: 'account'; member: Member; page: number }
  | { type: 'guests'; page: number }
  | { type: 'guest'; guest: Guest }
function Avatar({ member: m }: { member: Member }) {
  const [failed, setFailed] = useState(false)
  return m.avatar && !failed ? (
    <img
      className="aa-avatar"
      alt=""
      src={m.avatar}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  ) : (
    <span aria-hidden="true" className="aa-avatar">
      {m.name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((s) => s[0])
        .join('')
        .toUpperCase() || '?'}
    </span>
  )
}
const when = (s: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Hong_Kong',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(s))
function Fact({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="aa-fact">
      <span>{label}</span>
      <b>{value}</b>
    </div>
  )
}
export function CustomersPanel({
  data,
}: {
  data: Awaited<ReturnType<typeof loadCustomers>>
}) {
  const [stack, setStack] = useState<Screen[]>([]),
    [cache] = useState<RequestCache>(() => new Map())
  const s = stack.at(-1),
    period = useReportPeriod(),
    dates = reportDates(data.asOf, period)
  const values = dates.map(
    (d) => data.activity?.find((r) => r.day === d)?.registrations ?? 0,
  )
  const [input, setInput] = useState('')
  const push = (screen: Screen) => setStack((prev) => [...prev, screen])
  const replace = (screen: Screen) =>
    setStack((prev) => [...prev.slice(0, -1), screen])
  const directory = (day: string | null) => {
    setInput('')
    push({ type: 'members', day, query: '', page: 1 })
  }
  const openAccount = (member: Member) =>
    push({ type: 'account', member, page: 1 })
  const title =
    s?.type === 'members'
      ? s.day
        ? 'Sign-ups · ' + hkt(s.day, false)
        : 'Customer directory'
      : s?.type === 'account'
        ? s.member.name
        : s?.type === 'guest'
          ? 'Session ' + s.guest.label
          : 'Guest sessions'
  return (
    <section className="aa-report">
      <header className="aa-hero">
        <h2>
          Customer <em>insights</em>
        </h2>
        <p>Account growth and recent guest activity in one place.</p>
      </header>
      <div className="aa-insight-grid">
        <section className="aa-sheet">
          <h2>New registrations</h2>
          <small>
            Accounts created · {hkt(dates[0], false)} –{' '}
            {hkt(dates.at(-1)!, false)}
          </small>
          {data.activity ? (
            <>
              <p className="aa-stat">
                {values.reduce((a, b) => a + b, 0)} <small>new accounts</small>
              </p>
              <DayChart
                key={period}
                dates={dates}
                values={values}
                unit="registrations"
                onPick={(i) => directory(dates[i])}
              />
            </>
          ) : (
            <p role="status">Registration totals unavailable.</p>
          )}
        </section>
        <section className="aa-sheet">
          <h2>Customer directory</h2>
          <small>Registered customers and their orders</small>
          <div className="aa-faces">
            {data.latest?.map((m) => (
              <button
                key={m.id}
                title={m.name}
                aria-label={'View ' + m.name}
                onClick={() => openAccount(m)}
              >
                <Avatar member={m} />
              </button>
            ))}
          </div>
          <small>
            {data.latest?.length
              ? 'Recent sign-ups'
              : data.latest
                ? 'No registered customers yet.'
                : 'Recent accounts unavailable.'}
          </small>
          <div>
            <button className="aa-insight-cta" onClick={() => directory(null)}>
              <UsersRound size={16} /> Browse customers{' '}
              <ArrowUpRight size={15} />
            </button>
          </div>
        </section>
      </div>
      <section className="aa-sheet aa-guest-card">
        <header className="aa-chart-head">
          <div>
            <h2>
              <Globe size={20} /> Guest activity
            </h2>
            <small>Anonymous sessions seen today · Hong Kong time</small>
          </div>
          <button
            className="aa-insight-cta"
            onClick={() => push({ type: 'guests', page: 1 })}
          >
            View sessions <ArrowUpRight size={15} />
          </button>
        </header>
        {data.guests ? (
          <div className="aa-guest-stats">
            <Fact label="Active sessions" value={data.guests.seen} />
            <Fact label="First seen today" value={data.guests.fresh} />
            <Fact
              label="Last seen today"
              value={data.guests.last ? hkt(data.guests.last) : 'None'}
            />
          </div>
        ) : (
          <p>Session totals unavailable.</p>
        )}
      </section>
      {s && (
        <ReportDrawer
          title={title}
          onClose={() => setStack([])}
          onBack={
            stack.length > 1 ? () => setStack(stack.slice(0, -1)) : undefined
          }
        >
          {s.type === 'members' && (
            <>
              {!s.day && (
                <form
                  className="aa-customer-search"
                  onSubmit={(e) => {
                    e.preventDefault()
                    replace({ ...s, query: input.trim(), page: 1 })
                  }}
                >
                  <Search size={16} />
                  <input
                    value={input}
                    maxLength={100}
                    aria-label="Name or email"
                    placeholder="Name or email"
                    onChange={(e) => setInput(e.target.value)}
                  />
                  <button>Search</button>
                </form>
              )}
              <Remote
                key={JSON.stringify(s)}
                id={JSON.stringify(s)}
                cache={cache}
                read={async (): Promise<{ rows: Member[]; more: boolean }> =>
                  s.query
                    ? findCustomers(s.query, s.page)
                    : registrationList(s.day, s.page)
                }
              >
                {(r) => (
                  <>
                    {r.rows.map((m) => (
                      <button
                        key={m.id}
                        className="aa-record aa-member"
                        onClick={() => openAccount(m)}
                      >
                        <Avatar member={m} />
                        <span>
                          <b>{m.name}</b>
                          <small>
                            {m.registered
                              ? 'Joined ' + when(m.registered)
                              : m.emailHint}
                          </small>
                        </span>
                        <ChevronRight size={16} />
                      </button>
                    ))}
                    {!r.rows.length && <p>No matching accounts.</p>}
                    <Pager
                      page={s.page}
                      more={r.more}
                      onPage={(page) => replace({ ...s, page })}
                    />
                  </>
                )}
              </Remote>
            </>
          )}
          {s.type === 'account' && (
            <Remote
              key={'a' + s.member.id + s.page}
              id={'a' + s.member.id + s.page}
              cache={cache}
              read={() => customerHistory(s.member.id, s.page)}
            >
              {(r) => (
                <>
                  <div className="aa-member">
                    <Avatar member={s.member} />
                    {r.email}
                  </div>
                  <Fact
                    label="Registered"
                    value={r.registered ? when(r.registered) : 'Unavailable'}
                  />
                  <Fact label="Paid orders" value={r.paidCount} />
                  <Fact
                    label="Last payment"
                    value={r.lastPurchase ? when(r.lastPurchase) : 'None'}
                  />
                  <h3>Order history</h3>
                  {r.orders.map((o) => (
                    <ReportLink
                      prefetch={false}
                      key={o.order_id}
                      href={'/admin/orders?order=' + o.order_id}
                      className="aa-record"
                    >
                      <span>
                        <b>#{o.display_id || o.order_id}</b>
                        <small>{when(o.created_at)}</small>
                      </span>
                      {o.order_status}
                      <ArrowUpRight size={14} />
                    </ReportLink>
                  ))}
                  {!r.orders.length && <p>No orders yet.</p>}
                  <Pager
                    page={s.page}
                    more={r.more}
                    onPage={(page) => replace({ ...s, page })}
                  />
                </>
              )}
            </Remote>
          )}
          {s.type === 'guests' && (
            <Remote
              key={'g' + s.page}
              id={'g' + s.page}
              cache={cache}
              read={() => guestSessions(data.asOf, s.page)}
            >
              {(r) => (
                <>
                  {r.rows.map((g) => (
                    <button
                      key={g.label}
                      className="aa-record aa-member"
                      onClick={() => push({ type: 'guest', guest: g })}
                    >
                      <Globe />
                      <span>
                        <b>Session {g.label}</b>
                        <small>Last seen {when(g.last)}</small>
                      </span>
                      <ChevronRight size={16} />
                    </button>
                  ))}
                  {!r.rows.length && <p>No guest sessions seen today.</p>}
                  <Pager
                    page={s.page}
                    more={r.more}
                    onPage={(page) => replace({ ...s, page })}
                  />
                </>
              )}
            </Remote>
          )}
          {s.type === 'guest' && (
            <>
              <Fact label="First seen" value={when(s.guest.first)} />
              <Fact label="Last seen" value={when(s.guest.last)} />
              <Fact
                label="IP at session start"
                value={s.guest.ip ?? 'Not recorded'}
              />
              <Fact label="Country / region" value="Not recorded" />
            </>
          )}
        </ReportDrawer>
      )}
    </section>
  )
}
