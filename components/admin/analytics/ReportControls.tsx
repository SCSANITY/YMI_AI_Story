'use client'
import { useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ReportLink } from './ReportLink'
import type { ComponentProps } from 'react'
import { X, ArrowLeft } from 'lucide-react'
import { hkt, type Period } from '@/lib/admin-operational-analytics'

export function useReportPeriod(): Period {
  const p = useSearchParams().get('period')
  return p === '30' ? 30 : p === '7' ? 7 : 1
}
export function TabLink({
  href,
  ...rest
}: Omit<ComponentProps<typeof ReportLink>, 'href'> & { href: string }) {
  const period = useReportPeriod()
  const [path, query] = href.split('?')
  const params = new URLSearchParams(query)
  params.set('period', String(period))
  return <ReportLink {...rest} href={path + '?' + params} />
}
export function LocalPeriod() {
  const period = useReportPeriod()
  return (
    <div className="aa-dates">
      <small>Hong Kong time</small>
      <div aria-label="Reporting period">
        {([1, 7, 30] as const).map((n) => (
          <button
            key={n}
            aria-pressed={n === period}
            onClick={() => {
              const url = new URL(location.href)
              url.searchParams.set('period', String(n))
              window.history.replaceState(null, '', url)
            }}
          >
            {n === 1 ? 'Today' : n + 'd'}
          </button>
        ))}
      </div>
    </div>
  )
}

export function reportDates(asOf: string, days: number) {
  const end = Date.parse(asOf) + 8 * 3600000
  return Array.from({ length: days }, (_, i) =>
    new Date(end - (days - i - 1) * 86400000).toISOString().slice(0, 10),
  )
}

export function DayChart({
  dates,
  values,
  second,
  unit,
  onPick,
}: {
  dates: string[]
  values: number[]
  second?: number[]
  unit: string
  onPick: (i: number) => void
}) {
  const [focus, setFocus] = useState<number | null>(null)
  const peak = Math.max(1, ...values, ...(second || []))
  const rows = Math.min(8, peak)
  const label = (i: number) =>
    hkt(dates[i], false) +
    ' · ' +
    values[i] +
    ' ' +
    unit +
    (second ? ' · ' + second[i] + ' finals to print' : '')
  return (
    <div className="aa-dayplot">
      <div
        className={'aa-daygrid ' + (!second ? 'aa-dotplot' : '')}
        style={{
          gridTemplateColumns: 'repeat(' + dates.length + ', minmax(0,1fr))',
        }}
      >
        {dates.map((d, i) => (
          <button
            key={d}
            title={label(i)}
            aria-label={label(i)}
            onFocus={() => setFocus(i)}
            onPointerEnter={() => setFocus(i)}
            onClick={() => onPick(i)}
          >
            {second ? (
              <>
                <i style={{ height: (values[i] / peak) * 92 + '%' }} />
                <i style={{ height: (second[i] / peak) * 92 + '%' }} />
              </>
            ) : (
              Array.from({ length: rows }, (_, r) => (
                <i
                  key={r}
                  className={
                    r < Math.ceil((values[i] / peak) * rows) ? 'lit' : ''
                  }
                />
              ))
            )}
          </button>
        ))}
      </div>
      <div className="aa-dayaxis">
        {dates.map((d, i) => (
          <span key={d}>
            {dates.length <= 7 || i === 0 || i === dates.length - 1
              ? hkt(d, false)
              : ''}
          </span>
        ))}
      </div>
      <small aria-live="polite">
        {focus !== null && focus < dates.length
          ? label(focus)
          : 'Select a day for details'}
      </small>
    </div>
  )
}

export function ReportDrawer({
  title,
  onClose,
  onBack,
  children,
}: {
  title: string
  onClose: () => void
  onBack?: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    const trigger = document.activeElement as HTMLElement | null
    dialog.showModal()
    return () => {
      dialog.close()
      trigger?.focus()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="aa-drawer"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target !== ref.current) return
        const r = ref.current!.getBoundingClientRect()
        if (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        )
          onClose()
      }}
    >
      <header>
        {onBack && (
          <button onClick={onBack} aria-label="Back">
            <ArrowLeft size={16} />
          </button>
        )}
        <h2>{title}</h2>
        <button autoFocus onClick={onClose} aria-label="Close details">
          <X size={16} />
        </button>
      </header>
      {children}
    </dialog>
  )
}

export type RequestCache = Map<string, Promise<unknown>>
export function Remote<T>({
  id,
  cache,
  read,
  children,
}: {
  id: string
  cache: RequestCache
  read: () => Promise<T>
  children: (value: T) => ReactNode
}) {
  const [value, setValue] = useState<{ data: T } | { error: true } | null>(null)
  const [attempt, retry] = useState(0)
  const readRef = useRef(read)
  useEffect(() => {
    readRef.current = read
  }, [read])
  useEffect(() => {
    let live = true
    let task = cache.get(id) as Promise<T> | undefined
    if (!task) {
      task = readRef.current()
      if (cache.size >= 40) cache.delete(cache.keys().next().value!)
      cache.set(id, task)
    }
    task.then(
      (data) => {
        if (live) setValue({ data })
      },
      () => {
        if (cache.get(id) === task) cache.delete(id)
        if (live) setValue({ error: true })
      },
    )
    return () => {
      live = false
    }
  }, [cache, id, attempt])
  if (!value)
    return (
      <p role="status" className="aa-report-message">
        Loading details…
      </p>
    )
  if ('error' in value)
    return (
      <p role="alert" className="aa-report-message">
        These records could not be loaded.{' '}
        <button
          onClick={() => {
            setValue(null)
            retry((n) => n + 1)
          }}
        >
          Try again
        </button>
      </p>
    )
  return children(value.data)
}
export function Pager({
  page,
  more,
  onPage,
}: {
  page: number
  more: boolean
  onPage: (p: number) => void
}) {
  return (
    <nav aria-label="Record pages" className="aa-report-pager">
      <button disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <span>Page {page}</span>
      <button disabled={!more} onClick={() => onPage(page + 1)}>
        Next
      </button>
    </nav>
  )
}
