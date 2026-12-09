'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { PreviewComparison, PreviewThumbnail } from './PreviewComparison'
import { ArrowUpRight, ChevronLeft, X } from 'lucide-react'
import {
  readActivity,
  readDirectory,
  readList,
} from '@/app/admin/(protected)/analytics/actions'
import {
  bucketSize,
  hkt,
  metricKeys,
  metrics,
  type ActivityDetail,
  type ActivityRow,
  type Metric,
  type Overview,
  type PageRows,
} from '@/lib/admin-operational-analytics'

import { Avatar, IdentityKey, PersonButton, type Directory } from './Identity'
import { Pager } from './ReportControls'
import type { DirectoryGroup } from '@/lib/admin-operational-analytics-reports'
export type Screen =
  | {
      group: DirectoryGroup
      page: number
      title: string
      token?: string
      slot?: string
      subtitle?: string
    }
  | { list: Metric; page: number }
  | { record: ActivityRow }
function Badge({ status }: { status: string }) {
  return (
    <span className="aa-badge" data-status={status}>
      <i />
      {status}
    </span>
  )
}
function Row({
  row,
  open,
  byPayment = false,
  compact = false,
}: {
  row: ActivityRow
  open: (r: ActivityRow) => void
  byPayment?: boolean
  compact?: boolean
}) {
  return (
    <button className="aa-row" onClick={() => open(row)}>
      {row.kind === 'preview' && (
        <PreviewThumbnail key={row.image} src={row.image} />
      )}
      <span className="aa-grow">
        <strong>{row.title}</strong>
        <small>
          {row.kind === 'preview'
            ? row.identity
            : hkt(byPayment && row.paid ? row.paid : row.created)}
        </small>
      </span>
      <Badge status={row.status} />
      <span className="aa-tail">
        {row.kind === 'order' ? row.amount : hkt(row.created, !compact)}
      </span>
    </button>
  )
}
export function Drawer({
  stack,
  setStack,
  data,
}: {
  stack: Screen[]
  setStack: (a: Screen[]) => void
  data: Pick<Overview, 'period' | 'until' | 'start'>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const screen = stack.at(-1)!
  const positions = useRef(new WeakMap<Screen, number>())
  const [pages, setPages] = useState<Record<string, number>>({})
  const [attempt, setAttempt] = useState(0)
  type Response = {
    screen: Screen
    detail?: ActivityDetail
    list?: PageRows
    directory?: Directory
  }
  const history = useRef(new WeakMap<Screen, Promise<Response>>())
  const [response, setResponse] = useState<Response & { failed?: boolean }>()
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    let active = true
    const entries = history.current
    let task = entries.get(screen)
    if (!task) {
      task =
        'group' in screen
          ? readDirectory({
              until: data.until,
              days: data.period,
              group: screen.group,
              token: screen.token,
              slot: screen.slot,
              page: screen.page,
            }).then((directory) => ({ screen, directory }))
          : 'record' in screen
            ? readActivity(screen.record.kind, screen.record.id).then(
                (detail) => ({
                  screen,
                  detail,
                }),
              )
            : readList(screen.list, data.period, data.until, screen.page).then(
                (list) => ({ screen, list }),
              )
      entries.set(screen, task)
    }
    task
      .then((result) => {
        if (active) setResponse(result)
      })
      .catch(() => {
        entries.delete(screen)
        if (active) setResponse({ screen, failed: true })
      })
    return () => {
      active = false
    }
  }, [screen, data.period, data.until, attempt])
  const result = response?.screen === screen ? response : undefined
  const dir = result?.directory
  const person = dir?.rows[0]
  function showIdentity(token: string, title: string) {
    positions.current.set(screen, dialog.current?.scrollTop ?? 0)
    setStack([...stack, { group: 'detail', page: 1, title, token }])
  }
  const detail = result?.detail
  const visibleRow =
    detail?.row ?? ('record' in screen ? screen.record : undefined)
  useEffect(() => {
    if (dialog.current)
      dialog.current.scrollTop = positions.current.get(screen) ?? 0
  }, [screen, result])
  const open = (record: ActivityRow) => {
    positions.current.set(screen, dialog.current?.scrollTop ?? 0)
    setStack([...stack, { record }])
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="aa-detail-heading"
      className="aa-drawer"
      data-kind={visibleRow?.kind}
      data-list={'list' in screen ? screen.list : undefined}
      onCancel={() => setStack([])}
      onClick={(e) => {
        if (e.target === dialog.current) {
          const r = dialog.current!.getBoundingClientRect()
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            setStack([])
        }
      }}
    >
      <header>
        {stack.length > 1 && (
          <button
            aria-label="Back"
            onClick={() => setStack(stack.slice(0, -1))}
          >
            <ChevronLeft />
          </button>
        )}
        <h2 id="aa-detail-heading">
          {'group' in screen
            ? screen.title
            : 'list' in screen
              ? metrics[metricKeys.indexOf(screen.list)]
              : screen.record.kind === 'preview'
                ? 'Preview details'
                : 'Order details'}
        </h2>
        <button aria-label="Close details" onClick={() => setStack([])}>
          <X />
        </button>
      </header>
      {visibleRow?.kind === 'preview' && (
        <PreviewComparison
          key={visibleRow.id}
          row={visibleRow}
          badge={<Badge status={visibleRow.status} />}
          media={detail?.media}
          loading={!result}
          page={pages[visibleRow.id] ?? 0}
          onSelect={(page) =>
            setPages((current) => ({ ...current, [visibleRow.id]: page }))
          }
          retry={() => {
            history.current.delete(screen)
            setResponse(undefined)
            setAttempt((n) => n + 1)
          }}
        />
      )}
      {visibleRow?.kind === 'order' && (
        <section className="aa-detail-title">
          <Badge status={visibleRow.status} />
          <h3>{visibleRow.title}</h3>
          <small>{visibleRow.id}</small>
        </section>
      )}
      {!result && <p role="status">Loading records…</p>}
      {result?.failed && (
        <p role="alert">
          Could not load these records.{' '}
          <button onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </p>
      )}
      {'list' in screen && result?.list && (
        <>
          <p>
            {hkt(data.start, false)} – {hkt(data.until, false)} · HKT
          </p>
          {result.list.rows.map((row) => (
            <Row
              key={row.id}
              row={row}
              open={open}
              byPayment={screen.list === 'paid'}
            />
          ))}
          {!result.list.rows.length && <p>No records in this period.</p>}
          <footer>
            {[
              [-1, 'Previous'],
              [1, 'Next'],
            ].map(([step, title]) => (
              <button
                key={title}
                disabled={step === -1 ? screen.page === 0 : !result.list?.more}
                onClick={() =>
                  setStack([
                    ...stack.slice(0, -1),
                    { ...screen, page: screen.page + Number(step) },
                  ])
                }
              >
                {title}
              </button>
            ))}
          </footer>
        </>
      )}
      {'group' in screen && dir && (
        <>
          {screen.group === 'detail' ? (
            person ? (
              <>
                <div className="aa-insights">
                  <div className="feature">
                    <Avatar person={person} />
                    <h2>{person.name}</h2>
                    <IdentityKey p={person} />
                    {person.email && <p>{person.email}</p>}
                  </div>
                </div>
                <dl>
                  {[
                    [
                      person.kind === 'Guest' ? 'First seen' : 'Registered',
                      hkt(person.first_seen) + ' HKT',
                    ],
                    ['Last activity', hkt(person.activity) + ' HKT'],
                    ...(person.kind === 'Guest'
                      ? [
                          ['Last seen', hkt(person.seen) + ' HKT'],
                          ['Masked IP at creation', person.ip || 'Unavailable'],
                        ]
                      : []),
                    ['Current cart', person.cart],
                    ['Paid orders', person.paid],
                    [
                      'Last payment',
                      person.last_payment
                        ? hkt(person.last_payment) + ' HKT'
                        : '—',
                    ],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                <section className="aa-related">
                  <h3>Preview history · {person.previews}</h3>
                  {dir.history.map((row) => (
                    <Row key={row.id} row={row} open={open} />
                  ))}
                  {!dir.history.length && <p>No previews on this page.</p>}
                </section>
                <section className="aa-related">
                  <h3>Linked orders</h3>
                  {person.orders?.map((o) => (
                    <Link
                      className="aa-open"
                      key={o.order_id}
                      href={'/admin/orders?order=' + o.order_id}
                    >
                      #{o.display_id || o.order_id.slice(0, 8)} ·{' '}
                      {hkt(o.created_at)} · {o.order_status}{' '}
                      <ArrowUpRight size={16} />
                    </Link>
                  ))}
                  {!person.orders?.length && <p>No orders on this page.</p>}
                </section>
              </>
            ) : (
              <p>This identity is no longer available.</p>
            )
          ) : (
            <div className="aa-insights">
              <p>
                {screen.subtitle} · {dir.total} records
              </p>
              {dir.rows.map((p) => (
                <PersonButton
                  key={p.token}
                  p={p}
                  open={() => showIdentity(p.token, p.kind + ' details')}
                />
              ))}
            </div>
          )}
          {(screen.page > 1 || dir.more) && (
            <Pager
              page={screen.page}
              more={dir.more}
              onPage={(page) =>
                setStack([...stack.slice(0, -1), { ...screen, page }])
              }
            />
          )}
        </>
      )}
      {detail && (
        <>
          <dl>
            {[
              ...(detail.personalisation
                ? [
                    [
                      'Name in book',
                      detail.personalisation.child ?? 'Not recorded',
                    ],
                    ['Age', detail.personalisation.age ?? 'Not recorded'],
                    [
                      'Book language',
                      detail.personalisation.language ?? 'Not recorded',
                    ],
                  ]
                : []),
              ['Identity', detail.row.identity],
              ['Created (HKT)', hkt(detail.row.created)],
              ...(detail.row.kind === 'order'
                ? [
                    ['Order value', detail.row.amount],
                    [
                      'Paid (HKT)',
                      detail.row.paid
                        ? hkt(detail.row.paid)
                        : 'No recorded payment time',
                    ],
                  ]
                : [
                    [
                      'Cart',
                      detail.cart
                        ? 'Currently in cart'
                        : 'No current cart item',
                    ],
                    ['Job ID', detail.row.id],
                  ]),
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>
                  {k === 'Identity' && detail.row.identityKey ? (
                    <button
                      className="aa-identity-link"
                      onClick={() =>
                        showIdentity(
                          detail.row.identityKey!,
                          detail.row.identity,
                        )
                      }
                    >
                      {v} ↗
                    </button>
                  ) : (
                    v
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <section className="aa-related">
            <h3>
              {detail.row.kind === 'preview'
                ? 'Linked orders'
                : 'Linked previews'}
            </h3>
            {detail.related.length ? (
              detail.related.map((row) => (
                <Row key={row.id} row={row} open={open} />
              ))
            ) : (
              <p>No confirmed link for this record.</p>
            )}
          </section>
          {detail.row.kind === 'order' && (
            <Link
              className="aa-open"
              href={'/admin/orders?order=' + detail.row.id}
            >
              Open in Orders <ArrowUpRight size={16} />
            </Link>
          )}
        </>
      )}
    </dialog>
  )
}
export default function OverviewPanel({ data }: { data: Overview }) {
  const [stack, setStack] = useState<Screen[]>([])
  const [index, setIndex] = useState(
    data.series[0].indexOf(Math.max(...data.series[0])),
  )
  const list = (list: Metric) => setStack([{ list, page: 0 }])
  const open = (record: ActivityRow) => setStack([{ record }])
  const limit = Math.max(1, ...data.series.flat())
  const label = (i: number) =>
    data.period === 1
      ? String(i * 3).padStart(2, '0') + ':00'
      : hkt(
          new Date(
            Date.parse(data.start) + i * bucketSize(data.period),
          ).toISOString(),
          false,
        )
  return (
    <>
      <section className="aa-hero">
        <time>
          {hkt(data.start, false)} – {hkt(data.until, false)} · HKT
        </time>
        <h2>
          Studio <em>overview</em>
        </h2>
        <div className="aa-hero-bottom">
          <div className="aa-kpis">
            {metrics.map((name, i) => (
              <button key={name} onClick={() => list(metricKeys[i])}>
                <span>
                  {name}
                  <ArrowUpRight size={15} />
                </span>
                <strong>
                  {data.series[i].reduce((a, b) => a + b, 0).toLocaleString()}
                </strong>
                <span className="aa-spark" aria-hidden="true">
                  {data.series[i].map((n, j) => (
                    <i
                      key={j}
                      style={{
                        height: Math.max(
                          2,
                          (20 * n) / Math.max(1, ...data.series[i]),
                        ),
                      }}
                    />
                  ))}
                </span>
              </button>
            ))}
          </div>
          {data.previews[0] && (
            <button
              className="aa-latest"
              onClick={() => open(data.previews[0])}
            >
              <small>Latest request</small>
              {data.previews[0].title}
              <ArrowUpRight size={14} />
            </button>
          )}
        </div>
      </section>
      <div className="aa-tables">
        {[data.previews, data.orders].map((rows, i) => (
          <section key={i} className={i ? 'aa-orders' : 'aa-previews'}>
            <header>
              <h2>Recent {i ? 'orders' : 'previews'}</h2>
              <button onClick={() => list(metricKeys[i])}>
                View all <ArrowUpRight size={14} />
              </button>
            </header>
            {rows.map((row) => (
              <Row row={row} key={row.id} open={open} compact />
            ))}
            {!rows.length && <p>No records in this period.</p>}
          </section>
        ))}
      </div>
      <section className="aa-trend">
        <header>
          <div>
            <h2>Activity over time</h2>
            <small>
              {data.period === 1 ? '3-hour intervals' : 'Daily totals'} · HKT
            </small>
          </div>
          <output>
            {label(index)}{' '}
            {metrics.map((m, i) => (
              <span key={m}>
                {m} <b>{data.series[i][index]}</b>
              </span>
            ))}
          </output>
        </header>
        <div className="aa-bars">
          {data.series[0].map((_, j) => (
            <button
              key={j}
              aria-label={
                label(j) +
                ', ' +
                metrics.map((m, i) => m + ' ' + data.series[i][j]).join(', ')
              }
              aria-pressed={index === j}
              onPointerEnter={() => setIndex(j)}
              onFocus={() => setIndex(j)}
              onClick={() => setIndex(j)}
            >
              {data.series.map((s, i) => (
                <i key={i} style={{ height: (100 * s[j]) / limit + '%' }} />
              ))}
            </button>
          ))}
        </div>
        <footer>
          {label(0)}
          <span>{label(data.series[0].length - 1)}</span>
        </footer>
      </section>
      {stack.length > 0 && (
        <Drawer stack={stack} setStack={setStack} data={data} />
      )}
    </>
  )
}
