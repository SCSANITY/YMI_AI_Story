'use client'
import {
  useEffect,
  useSyncExternalStore,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { ReportDrawer } from './ReportControls'
import './stories.css'

export type StoryStats = {
  id: string
  title: string
  cover: string
  previews: number
  converted: number
}
const metrics = ['Previews', 'Converted', 'Rate']
const directions = ['Sort Descending', 'Sort Ascending']
const labels = [
  'Most previews',
  'Most converted previews',
  'Highest conversion rate',
]
const palette = [
  '#f18a54',
  '#efb84f',
  '#ab97ed',
  '#6db6d2',
  '#e78b9e',
  '#77bda6',
  '#b38a71',
  '#a9a4a0',
  '#bf73ab',
  '#8cad53',
  '#e65545',
  '#658de3',
  '#e1cc79',
  '#a05c4d',
  '#66c8c4',
  '#bb8fd0',
  '#b2b7db',
  '#e8a578',
]
function percent(n: number, total: number) {
  return total ? ((100 * n) / total).toFixed(1).replace(/\.0$/, '') + '%' : '—'
}
function point(degrees: number, r: number) {
  const a = (degrees * Math.PI) / 180
  return [120 + Math.cos(a) * r, 120 + Math.sin(a) * r].join(',')
}
function arc(from: number, to: number) {
  return (
    'M' +
    point(from, 91) +
    ' A91 91 0 ' +
    Number(to - from > 180) +
    ' 1 ' +
    point(to, 91)
  )
}
const ticks = Array.from({ length: 57 }, (_, i) => {
  const a = 140 + (i * 260) / 56
  return (
    <path
      key={i}
      stroke="#fff2da"
      opacity={i % 4 ? 0.29 : 0.58}
      strokeWidth="1.4"
      d={'M' + point(a, 107) + ' L' + point(a, i % 4 ? 111 : 115)}
    />
  )
})
function SortMenu({
  label,
  options,
  value,
  choose,
}: {
  label: string
  options: string[]
  value: number
  choose: (i: number) => void
}) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    function outside(event: Event) {
      if (ref.current && !ref.current.contains(event.target as Node))
        ref.current.open = false
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [])
  function close() {
    const menu = ref.current!
    menu.open = false
    menu.querySelector('summary')?.focus()
  }
  function key(event: KeyboardEvent) {
    if (event.key === 'Escape') close()
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    const menu = ref.current!
    menu.open = true
    const buttons = Array.from(menu.querySelectorAll('button'))
    const index = buttons.findIndex((b) => b === document.activeElement)
    buttons[
      index < 0
        ? value
        : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) %
          buttons.length
    ].focus()
  }
  return (
    <details
      ref={ref}
      name="story-sort"
      onKeyDown={key}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          e.currentTarget.open = false
      }}
    >
      <summary aria-label={label + ', ' + options[value]}>
        {options[value]}
      </summary>
      <div>
        {options.map((option, i) => (
          <button
            key={option}
            aria-pressed={value === i}
            onClick={() => {
              choose(i)
              close()
            }}
          >
            {option}
          </button>
        ))}
      </div>
    </details>
  )
}

// Keep the sort across reporting-period remounts in this tab.
const defaultSort = [0, 0]
let currentSort = defaultSort
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
function choose(next: number[]) {
  currentSort = next
  listeners.forEach((listener) => listener())
}

export function StoryPerformance({ stories }: { stories: StoryStats[] }) {
  const sort = useSyncExternalStore(
    subscribe,
    () => currentSort,
    () => defaultSort,
  )
  const [expanded, expand] = useState(false)
  const [pin, setPin] = useState('')
  const [hover, setHover] = useState('')
  if (!stories.length)
    return (
      <section className="aa-sheet">
        <h2>Story performance</h2>
        <p>No previews in this period.</p>
      </section>
    )
  const [metric, ascending] = sort
  const data = stories.map((s, i) => ({
    ...s,
    color: palette[i] ?? 'hsl(' + i * 137.5 + ' 58% 66%)',
    rate: s.converted / s.previews,
  }))
  const score = (s: (typeof data)[number]) =>
    [s.previews, s.converted, s.rate][metric]
  const ranked = [...data].sort(
    (a, b) => score(b) - score(a) || b.previews - a.previews,
  )
  const best = ranked[0]
  if (ascending) ranked.sort((a, b) => score(a) - score(b))
  const active = data.find((s) => s.id === (hover || pin))
  const story = active ?? best
  const totals = { previews: 0, converted: 0 }
  for (const s of data) {
    totals.previews += s.previews
    totals.converted += s.converted
  }
  function interact(id: string, fromDrawer = false) {
    return {
      'aria-pressed': pin === id,
      onPointerMove: (e: PointerEvent) => {
        if (e.pointerType === 'mouse' && pin !== id) setHover(id)
      },
      onPointerLeave: () => setHover(''),
      onFocus: () => setHover(id),
      onBlur: () => setHover(''),
      onClick: () => {
        setHover('')
        setPin(!fromDrawer && pin === id ? '' : id)
        if (fromDrawer) expand(false)
      },
    }
  }
  function ranking(full: boolean) {
    return (
      <>
        <div className="sorters">
          <span>Sort by</span>
          <SortMenu
            label="Sort metric"
            options={metrics}
            value={metric}
            choose={(i) => choose([i, ascending])}
          />
          <SortMenu
            label="Sort direction"
            options={directions}
            value={ascending}
            choose={(i) => choose([metric, i])}
          />
        </div>
        <div className="mix" title="Share of all previews">
          {ranked.map((s) => (
            <i key={s.id} style={{ flex: s.previews, background: s.color }} />
          ))}
        </div>
        <div className="rows">
          <div className="line">
            <span>Story</span>
            {metrics.map((m, i) => (
              <span key={m} className={metric === i ? 'chosen' : ''}>
                {m}
                {metric === i && (ascending ? ' ↑' : ' ↓')}
              </span>
            ))}
          </div>
          {(full ? ranked : ranked.slice(0, 5)).map((s) => (
            <button
              className="line"
              key={s.id}
              {...interact(s.id, full)}
              data-active={active === s}
            >
              <span>
                <i className="dot" style={{ background: s.color }} />
                {s.title}
              </span>
              {(['previews', 'converted'] as const).map((field) => (
                <span key={field}>
                  <b>{s[field]}</b>
                  <small>{percent(s[field], totals[field])}</small>
                </span>
              ))}
              <span>{percent(s.converted, s.previews)}</span>
            </button>
          ))}
        </div>
      </>
    )
  }

  return (
    <section
      className="aa-stories"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !expanded) {
          setHover('')
          setPin('')
        }
      }}
    >
      <header>
        <div>
          <h2>Story performance</h2>
          <p>Share of all previews and those that led to a paid order.</p>
        </div>
        <div className="summary">
          <strong>{percent(totals.converted, totals.previews)}</strong> Preview
          conversion
        </div>
      </header>
      <div className="story-grid">
        <div className="visual">
          <div className="charts">
            {(['previews', 'converted'] as const).map((field) => {
              const total = totals[field]
              let angle = 140
              const segments = data.filter((s) => s[field])
              return (
                <div className="chart" key={field}>
                  <b>
                    {field === 'previews'
                      ? 'All previews'
                      : 'Converted previews'}
                  </b>
                  <div className="story-arc">
                    <svg viewBox="0 0 240 202">
                      {ticks}
                      {!total && (
                        <path
                          d={arc(140, 400)}
                          stroke="#ffffff24"
                          strokeWidth="18"
                          strokeLinecap="round"
                          fill="none"
                        />
                      )}
                      {segments.map((s, j) => {
                        const from = angle
                        angle += (s[field] / total) * 260
                        const gap = Math.min(1, (angle - from) / 5)
                        const start = from + gap,
                          end = angle - gap
                        function cap(deg: number, first: boolean) {
                          return (
                            <path
                              fill={s.color}
                              d={
                                'M' +
                                point(deg, 82) +
                                ' A9 9 0 0 ' +
                                Number(first) +
                                ' ' +
                                point(deg, 100) +
                                ' Z'
                              }
                            />
                          )
                        }
                        const actions = interact(s.id)
                        return (
                          <g
                            className="seg"
                            role="button"
                            tabIndex={0}
                            key={s.id}
                            aria-label={
                              s.title +
                              ', ' +
                              s[field] +
                              ' of ' +
                              total +
                              ' ' +
                              field
                            }
                            {...actions}
                            opacity={!active || active === s ? 1 : 0.32}
                            onKeyDown={(e) => {
                              if (['Enter', ' '].includes(e.key)) {
                                e.preventDefault()
                                actions.onClick()
                              }
                            }}
                          >
                            <path
                              fill="none"
                              stroke={s.color}
                              strokeWidth="18"
                              d={arc(start, end)}
                            />
                            {j === 0 && cap(start, true)}
                            {j === segments.length - 1 && cap(end, false)}
                            <path
                              fill="none"
                              stroke="transparent"
                              strokeWidth="34"
                              d={arc(from, angle)}
                            />
                          </g>
                        )
                      })}
                    </svg>
                    <div className="center">
                      <strong>{active ? active[field] : total}</strong>
                      <small>
                        {active
                          ? percent(active[field], total) + ' of ' + total
                          : field === 'previews'
                            ? 'Preview jobs'
                            : 'Led to payment'}
                      </small>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="insight">
            {story.cover && (
              <img alt="" src={story.cover} width="78" height="78" />
            )}
            <div>
              <small>
                {active
                  ? pin === story.id
                    ? 'Pinned story'
                    : 'Selected story'
                  : labels[metric]}
              </small>
              <b>
                <i className="dot" style={{ background: story.color }} />
                {story.title}
              </b>
              <dl>
                {['Previews', 'Converted', 'Conversion'].map((label, i) => (
                  <div key={label} className={metric === i ? 'highlight' : ''}>
                    <dt>{label}</dt>
                    <dd>
                      {
                        [
                          story.previews,
                          story.converted,
                          percent(story.converted, story.previews),
                        ][i]
                      }
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>
        <div className="ranking">
          <header>
            <h3>Story ranking</h3>
            {data.length > 5 && (
              <button
                className="story-view-all"
                aria-haspopup="dialog"
                onClick={() => expand(true)}
              >
                View all {data.length} ↗
              </button>
            )}
          </header>
          {ranking(false)}
          {expanded && (
            <ReportDrawer
              title="Story ranking"
              onClose={() => {
                setHover('')
                expand(false)
              }}
            >
              {ranking(true)}
            </ReportDrawer>
          )}
        </div>
      </div>
    </section>
  )
}
