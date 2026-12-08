'use client'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { ArrowLeft, ArrowUpRight, Search, ChevronRight } from 'lucide-react'
import {
  findCustomers,
  customerHistory,
} from '@/app/admin/(protected)/analytics/actions'

const date = (value: string) =>
  new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeZone: 'Asia/Hong_Kong',
  }).format(new Date(value))

export function CustomersPanel({
  initial,
}: {
  initial: Awaited<ReturnType<typeof findCustomers>>
}) {
  const [list, setList] = useState(initial)
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState('')
  const [detail, setDetail] = useState<Awaited<
    ReturnType<typeof customerHistory>
  > | null>(null)
  const [orderPage, setOrderPage] = useState(1)
  const [error, setError] = useState('')
  const [busy, transition] = useTransition()
  function run(action: () => Promise<void>) {
    setError('')
    transition(async () => {
      try {
        await action()
      } catch {
        setError('Could not load these records. Please try again.')
      }
    })
  }
  function search(term: string, next: number) {
    run(async () => {
      const result = await findCustomers(term, next)
      setList(result)
      setQuery(term)
      setPage(next)
    })
  }
  function open(id: string, next: number) {
    run(async () => {
      const result = await customerHistory(id, next)
      setDetail(result)
      setSelected(id)
      setOrderPage(next)
    })
  }
  return (
    <section className="aa-report">
      <header className="aa-hero">
        <h2>
          Customer <em>directory</em>
        </h2>
      </header>
      <section className="aa-sheet" aria-busy={busy}>
        {busy && <p role="status">Loading records…</p>}
        {error && <p role="alert">{error}</p>}
        {detail ? (
          <>
            <button
              className="aa-back"
              disabled={busy}
              onClick={() => {
                setDetail(null)
                setError('')
              }}
            >
              <ArrowLeft size={15} /> Back to customers
            </button>
            <header>
              <h2>{detail.name}</h2>
              <p>{detail.email}</p>
            </header>
            <dl className="aa-account-facts">
              <div>
                <dt>Registered</dt>
                <dd>
                  {detail.registered ? date(detail.registered) : 'Unavailable'}
                </dd>
              </div>
              <div>
                <dt>Paid orders</dt>
                <dd>{detail.paidCount}</dd>
              </div>
              <div>
                <dt>Last payment</dt>
                <dd>
                  {detail.lastPurchase ? date(detail.lastPurchase) : 'None'}
                </dd>
              </div>
            </dl>
            <h3>Linked orders</h3>
            {detail.orders.length === 0 ? (
              <p>No orders linked to this account.</p>
            ) : (
              detail.orders.map((order) => (
                <Link
                  className="aa-record"
                  prefetch={false}
                  key={order.order_id}
                  href={'/admin/orders?order=' + order.order_id}
                >
                  <span>
                    <b>#{order.display_id || order.order_id}</b>
                    <small>{date(order.created_at)}</small>
                  </span>
                  <span>
                    {order.order_status}
                    <ArrowUpRight size={16} />
                  </span>
                </Link>
              ))
            )}
          </>
        ) : (
          <>
            <header>
              <h2>Registered accounts</h2>
              <p>Includes customers who have yet to place an order.</p>
            </header>
            <form
              className="aa-customer-search"
              onSubmit={(event) => {
                event.preventDefault()
                if (!busy) search(input, 1)
              }}
            >
              <Search size={17} />
              <input
                type="search"
                value={input}
                maxLength={100}
                aria-label="Name or email"
                placeholder="Name or email"
                onChange={(e) => setInput(e.target.value)}
              />
              <button disabled={busy}>Search</button>
            </form>
            {list.rows.length === 0 ? (
              <p>No matching accounts.</p>
            ) : (
              list.rows.map((row) => (
                <button
                  className="aa-record"
                  disabled={busy}
                  key={row.id}
                  onClick={() => open(row.id, 1)}
                >
                  <span>
                    <b>{row.name}</b>
                    <small>{row.emailHint}</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))
            )}
          </>
        )}
        <nav
          className="aa-report-pager"
          aria-label={detail ? 'Order pages' : 'Directory pages'}
        >
          <button
            disabled={busy || (detail ? orderPage : page) === 1}
            onClick={() =>
              detail ? open(selected, orderPage - 1) : search(query, page - 1)
            }
          >
            Previous
          </button>
          <span>Page {detail ? orderPage : page}</span>
          <button
            disabled={busy || !(detail ? detail.more : list.more)}
            onClick={() =>
              detail ? open(selected, orderPage + 1) : search(query, page + 1)
            }
          >
            Next
          </button>
        </nav>
      </section>
    </section>
  )
}
