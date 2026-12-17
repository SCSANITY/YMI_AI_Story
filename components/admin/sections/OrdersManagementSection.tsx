'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  BookOpen,
  CalendarDays,
  ChevronDown,
  CloudOff,
  Inbox,
  Layers,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useOrderArchive } from './orders/OrderArchive'
import { OrderManagementCard } from './orders/OrderManagementCard'
import { tones } from './orders/OrderOverview'
import { attentionKeys, attentionLabels, orderAttention, quantity, type Attention } from './orders/attention'
import { isOrderRow, ORDER_GROUP_OPTIONS, type OrderGroup, type OrderRow } from './orders/types'
import { adminOrderMatchesView, normalizeAdminOrderView } from '@/lib/admin-orders'
import s from './orders/Orders.module.css'

const PAGE_SIZE = 20
type Page = {
  rows: OrderRow[]
  view: OrderGroup
  page: number
  total: number
  more: boolean
  loadedAt: string
  voiceUnavailable: boolean
}
type Failure = { append: boolean; detail: string }

function Select({
  icon: Icon,
  label,
  children,
  value,
  onChange,
}: {
  icon: LucideIcon
  label: string
  children: ReactNode
  value: string
  onChange: (value: string) => void
}) {
  return (
    <label className={s.pick}>
      <Icon size={16} />
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {children}
      </select>
      <ChevronDown size={14} />
    </label>
  )
}

function loadedTime() {
  return (
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Hong_Kong',
    }).format(new Date()) + ' HKT'
  )
}

export function OrdersManagementSection({ initialOrderId = null }: { initialOrderId?: string | null }) {
  const [now, setNow] = useState(() => Date.now())
  const [orderGroup, setOrderGroup] = useState<OrderGroup>('active')
  const [focusedOrderId, setFocusedOrderId] = useState(initialOrderId)
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null)
  const [date, setDate] = useState('')
  const [edition, setEdition] = useState('')
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [flag, setFlag] = useState<Attention | null>(null)
  const [list, setList] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [wide, setWide] = useState(false)
  const chips = useRef<HTMLDivElement>(null)
  const [result, setResult] = useState<Page | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [busy, setBusy] = useState<'query' | 'refresh' | 'more' | null>('query')
  const listRequestIntentRef = useRef(0)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(input.trim()), 320)
    return () => window.clearTimeout(timer)
  }, [input])

  const loadOrders = useCallback(
    async (mode: 'query' | 'refresh' | 'more', page = 1) => {
      const intent = ++listRequestIntentRef.current
      const append = mode === 'more'
      setBusy(mode)
      if (mode === 'query') {
        setResult(null)
        setFailure(null)
        setExpandedOrderId(null)
      }
      let detail = 'Connection error'
      try {
        const params = new URLSearchParams({
          view: orderGroup,
          search,
          page: String(page),
          pageSize: String(PAGE_SIZE),
        })
        if (edition) params.set('edition', edition)
        if (date) params.set('date', date)
        if (focusedOrderId) params.set('orderId', focusedOrderId)
        const response = await fetch('/api/admin/orders?' + params, {
          credentials: 'include',
          cache: 'no-store',
        })
        if (intent !== listRequestIntentRef.current) return
        detail = 'HTTP ' + response.status
        if (response.status === 401 || response.status === 403) {
          setResult(null)
          setExpandedOrderId(null)
        }
        if (!response.ok) throw new Error()
        detail = 'Invalid response'
        const data = await response.json()
        if (intent !== listRequestIntentRef.current) return
        if (
          data?.ok !== true ||
          !Array.isArray(data.orders) ||
          !data.orders.every(isOrderRow) ||
          !Number.isSafeInteger(data.total)
        )
          throw new Error()
        const rows: OrderRow[] = data.orders
        const loadedAt = loadedTime()
        setResult((prev) => {
          // A newer order may have shifted the page boundary since the previous read.
          const existing = append && prev ? prev.rows : []
          const ids = new Set(existing.map((o) => o.order_id))
          return {
            rows: [...existing, ...rows.filter((o) => !ids.has(o.order_id))],
            view: focusedOrderId ? normalizeAdminOrderView(data.view) : orderGroup,
            page,
            total: data.total,
            more: data.hasMore === true,
            loadedAt: append && prev ? prev.loadedAt : loadedAt,
            voiceUnavailable: Boolean(data.voiceUnavailable || (append && prev?.voiceUnavailable)),
          }
        })
        setNow(Date.now())
        setFailure(null)
        if (focusedOrderId && rows.some((o) => o.order_id === focusedOrderId))
          setExpandedOrderId(focusedOrderId)
      } catch {
        if (intent === listRequestIntentRef.current) setFailure({ append, detail })
      } finally {
        if (intent === listRequestIntentRef.current) setBusy(null)
      }
    },
    [orderGroup, search, edition, date, focusedOrderId],
  )

  useEffect(() => {
    const pending = listRequestIntentRef
    void loadOrders('query')
    return () => {
      // Invalidate outstanding refreshes as well as the initial query.
      pending.current++
    }
  }, [loadOrders])

  const view = result?.view ?? orderGroup
  function changeFilters(group = view) {
    archive.clear()
    setExpandedOrderId(null)
    setFocusedOrderId(null)
    setOrderGroup(group)
    setFlag(null)
  }
  function reset() {
    resetTo('active')
  }
  function resetTo(group: OrderGroup) {
    changeFilters(group)
    setInput('')
    setSearch('')
    setEdition('')
    setDate('')
  }
  function handleCommitted(order: OrderRow) {
    listRequestIntentRef.current++
    setBusy(null)
    const remove = !focusedOrderId && !adminOrderMatchesView(order.order_status, view, order.book_progress)
    if (remove) setExpandedOrderId(null)
    setResult(
      (prev) =>
        prev && {
          ...prev,
          rows: remove
            ? prev.rows.filter((o) => o.order_id !== order.order_id)
            : prev.rows.map((o) => (o.order_id === order.order_id ? order : o)),
          total: remove ? Math.max(0, prev.total - 1) : prev.total,
        },
    )
  }

  const entries = (result?.rows ?? []).map((order) => ({ order, flags: orderAttention(order, now) }))
  const matches = entries.filter(({ flags }) => !flag || flags.includes(flag))
  const archive = useOrderArchive(
    matches.map(({ order }) => order),
    view === 'archived',
    !!busy || !!failure || input.trim() !== search,
    (ids) => {
      setExpandedOrderId(null)
      setResult(
        (prev) =>
          prev && {
            ...prev,
            rows: prev.rows.filter((row) => !ids.has(row.order_id)),
            total: Math.max(0, prev.total - ids.size),
          },
      )
      if (focusedOrderId) {
        setOrderGroup(view)
        setFocusedOrderId(null)
      } else {
        void loadOrders('refresh')
      }
    },
    () => resetTo(view === 'archived' ? 'active' : 'archived'),
  )
  const changed = !!(focusedOrderId || input || search || date || edition || flag || orderGroup !== 'active')
  const cold = !!failure && !result
  const retry = (
    <button
      type="button"
      className={s.retry}
      disabled={!!busy}
      onClick={() =>
        void (failure?.append && result ? loadOrders('more', result.page + 1) : loadOrders('refresh'))
      }
    >
      <RefreshCw size={15} className={busy ? s.spin : ''} />
      {busy ? 'Loading…' : cold ? 'Reload orders' : 'Try again'}
    </button>
  )
  return (
    <section className={s.desk} aria-label="Orders">
      <div className={s.filters}>
        <div className={s.fields}>
          <label className={s.search}>
            <Search size={18} />
            <input
              aria-label="Search order, customer, or email"
              placeholder="Order number, name or email"
              value={input}
              onChange={(e) => {
                changeFilters()
                setInput(e.target.value)
              }}
            />
            {input && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  changeFilters()
                  setInput('')
                  setSearch('')
                }}
              >
                <X size={15} />
              </button>
            )}
          </label>
          <Select
            icon={Layers}
            label="Order group"
            value={view}
            onChange={(v) => changeFilters(normalizeAdminOrderView(v))}
          >
            {ORDER_GROUP_OPTIONS.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
          <button
            type="button"
            className={s.extraToggle}
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <SlidersHorizontal size={15} />
            Filters{edition || date ? ' •' : ''}
          </button>
          <div className={s.extras + (filtersOpen ? ' ' + s.shown : '')}>
            <label className={s.date}>
              <CalendarDays size={16} />
              <input
                type="date"
                aria-label="Placed date (Hong Kong)"
                title="Placed date (Hong Kong)"
                value={date}
                onChange={(e) => {
                  changeFilters()
                  setDate(e.target.value)
                }}
              />
              {!date && <span>Order date</span>}
            </label>
            <Select
              icon={BookOpen}
              label="Book type"
              value={edition}
              onChange={(v) => {
                changeFilters()
                setEdition(v)
              }}
            >
              <option value="">Book type</option>
              <option value="digital">PDF only</option>
              <option value="basic">Hardcover</option>
              <option value="supreme">Hardcover + Voice</option>
            </Select>
          </div>
          {!cold && (
            <button
              type="button"
              className={s.refresh}
              disabled={!!busy}
              title="Refresh orders"
              aria-label="Refresh orders"
              onClick={() => {
                archive.clear()
                void loadOrders('refresh')
              }}
            >
              <RefreshCw size={17} className={busy ? s.spin : ''} />
            </button>
          )}
        </div>
        {result && (
          <>
            <div className={s.chipWrap + (wide ? ' ' + s.wide : '')}>
              <div
                className={s.chips}
                ref={chips}
                id="quickfilters"
                role="group"
                aria-label="Filter loaded orders by attention"
              >
                <button
                  type="button"
                  aria-pressed={!flag}
                  onClick={() => {
                    archive.clear()
                    setFlag(null)
                  }}
                >
                  All <b>{entries.length}</b>
                </button>
                {attentionKeys.map((key) => {
                  const n = entries.filter((e) => e.flags.includes(key)).length
                  const unknown = key === 'voice' && result.voiceUnavailable
                  return (
                    <button
                      type="button"
                      key={key}
                      aria-pressed={flag === key}
                      disabled={flag !== key && !n}
                      onClick={() => {
                        archive.clear()
                        setFlag(flag === key ? null : key)
                      }}
                    >
                      <i className={tones[key]} />
                      {attentionLabels[key]} <b>{unknown ? (n ? n + '+' : '—') : n}</b>
                    </button>
                  )
                })}
              </div>
              <button
                type="button"
                aria-controls="quickfilters"
                aria-expanded={wide}
                className={s.allChips}
                aria-label={wide ? 'Collapse quick filters' : 'Show all quick filters'}
                onClick={() => {
                  setWide(!wide)
                  if (wide)
                    requestAnimationFrame(() =>
                      chips.current
                        ?.querySelector('button[aria-pressed=true]')
                        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
                    )
                }}
              >
                <ChevronDown size={18} />
              </button>
            </div>
            {result.voiceUnavailable && (
              <p className={s.notice} role="status">
                Voice status unavailable for some orders. Refresh to try again.
              </p>
            )}
            {result.more && (
              <p className={s.notice}>
                Quick filters cover {entries.length} of {result.total} orders loaded. Load more to include
                older orders.
              </p>
            )}
          </>
        )}
      </div>

      {cold ? (
        <div role="alert" className={s.blank}>
          <div className={s.signal}>
            <CloudOff size={30} />
          </div>
          <h2>Unable to load orders</h2>
          <p>We couldn’t retrieve your orders. Please try again.</p>
          {retry}
          <details>
            <summary>Technical details</summary>
            <code>ORDERS_LOAD_FAILED · {failure.detail}</code>
          </details>
          {changed && (
            <button type="button" onClick={reset}>
              Clear filters
            </button>
          )}
        </div>
      ) : !result ? (
        <p role="status" className={s.notice}>
          Loading orders…
        </p>
      ) : (
        <>
          {failure && (
            <div role="alert" className={s.stale}>
              <AlertTriangle size={19} />
              <span>
                <b>{failure.append ? 'Couldn’t load more orders.' : 'Refresh failed.'}</b> Showing saved
                results from {result.loadedAt}. Recent changes may be missing.
              </span>
              {retry}
            </div>
          )}
          <div className={s.strip}>
            <div className={s.counter} role="status">
              <b>{quantity(matches.length, 'order')}</b>
              <span>{busy ? 'Loading…' : (failure ? 'Saved ' : 'Updated ') + result.loadedAt}</span>
              {changed && (
                <button type="button" onClick={reset}>
                  Clear filters
                </button>
              )}
            </div>
            <div className={s.tools}>
              {archive.select}
              <div className={s.views}>
                <button type="button" aria-label="Cards" aria-pressed={!list} onClick={() => setList(false)}>
                  <LayoutGrid size={15} />
                  <span>Cards</span>
                </button>
                <button type="button" aria-label="List" aria-pressed={list} onClick={() => setList(true)}>
                  <List size={17} />
                  <span>List</span>
                </button>
              </div>
            </div>
          </div>
          {archive.panel}
          {!matches.length && !expandedOrderId && (
            <div className={s.blank}>
              <div className={s.signal}>
                <Inbox size={28} />
              </div>
              <h2>{changed ? 'No matching orders' : 'No orders yet'}</h2>
              {changed && (
                <>
                  <p>
                    {result.more
                      ? 'Load more to check older orders.'
                      : 'Try another order number or change your filters.'}
                  </p>
                  <button type="button" className={s.retry} onClick={reset}>
                    Clear all filters
                  </button>
                </>
              )}
            </div>
          )}
          <div className={list ? s.ledger : s.tickets}>
            {list && matches.length > 0 && (
              <div className={s.line + ' ' + s.labels}>
                {['Order · HKT', 'Customer', 'Books', 'Stage', 'PDF', 'Print', 'Attention'].map((x) => (
                  <span key={x}>{x}</span>
                ))}
              </div>
            )}
            {entries.map(({ order, flags }) => (
              <OrderManagementCard
                archive={archive.control(order)}
                key={order.order_id}
                order={order}
                orderGroup={view}
                now={now}
                list={list}
                attention={flags}
                hidden={!!flag && !flags.includes(flag) && expandedOrderId !== order.order_id}
                expanded={expandedOrderId === order.order_id}
                onToggle={() =>
                  setExpandedOrderId((current) => (current === order.order_id ? null : order.order_id))
                }
                onCommitted={handleCommitted}
              />
            ))}
          </div>
          {result.more && !failure?.append && (
            <button
              type="button"
              className={s.loadMore}
              disabled={!!busy}
              onClick={() => void loadOrders('more', result.page + 1)}
            >
              {busy === 'more' ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}
    </section>
  )
}
