'use client'

import { useId, useState } from 'react'
import type { VisitMetricRow } from '@/lib/admin-audience-analytics'

const shortDate = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

export function DailyTrend({
  trend,
  since,
  until,
  available,
}: {
  trend: VisitMetricRow[]
  since: string
  until: string
  available: boolean
}) {
  const [selected, setDay] = useState(trend.length - 1)
  const day = Math.min(selected, trend.length - 1)
  const fillId = useId()
  const half = Math.max(
    1,
    Math.ceil(Math.max(0, ...trend.map((row) => row.pageviews)) / 2),
  )
  const max = half * 2
  const point = (i: number) => [
    (i / Math.max(1, trend.length - 1)) * 600,
    110 - (trend[i].pageviews / max) * 102,
  ]
  const points = trend.map((_, i) => point(i).join(',')).join(' ')
  const [x, y] = day >= 0 ? point(day) : [0, 0]
  return (
    <section className="aa-trend">
      <header>
        <h2>Daily page views</h2>
        <span className="aa-series-key">Page views</span>
      </header>
      {available && day >= 0 ? (
        <>
          <div className="aa-plot">
            <div className="aa-y-ticks" aria-hidden="true">
              {[max, half, 0].map((n, i) => (
                <span key={n} style={{ top: ((8 + 51 * i) / 118) * 100 + '%' }}>
                  {n.toLocaleString('en-US')}
                </span>
              ))}
            </div>
            <svg
              role="img"
              aria-label="Daily page views trend"
              viewBox="0 0 600 118"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient
                  id={fillId}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                  gradientUnits="objectBoundingBox"
                >
                  <stop stopColor="#ffb175" stopOpacity=".32" />
                  <stop offset="1" stopColor="#ffb175" stopOpacity=".02" />
                </linearGradient>
              </defs>
              <path
                d="M0 8H600 M0 59H600 M0 110H600"
                stroke="#ddcfc1"
                strokeDasharray="3 5"
                vectorEffect="non-scaling-stroke"
              />
              <polygon
                points={'0,118 ' + points + ' 600,118'}
                fill={`url(#${fillId})`}
              />
              <polyline
                points={points}
                fill="none"
                stroke="#a45230"
                strokeWidth="2.5"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <div
              className="aa-crosshair"
              aria-hidden="true"
              style={{ left: (x / 600) * 100 + '%' }}
            >
              <i style={{ top: (y / 118) * 100 + '%' }} />
            </div>
            <div
              className="aa-chart-tip"
              aria-hidden="true"
              style={{
                left: (x / 600) * 100 + '%',
                top: (y / 118) * 100 + '%',
                translate: `${(-x / 600) * 100}% ${y < 56 ? '14px' : 'calc(-100% - 12px)'}`,
              }}
            >
              <time>
                {shortDate.format(new Date(trend[day].key + 'T00:00:00Z'))}
              </time>
              <b>{trend[day].pageviews.toLocaleString('en-US')} views</b>
            </div>
            <input
              type="range"
              step="1"
              aria-label="Inspect daily page views"
              aria-valuetext={
                trend[day].key + ' · ' + trend[day].pageviews + ' page views'
              }
              min="0"
              max={trend.length - 1}
              value={day}
              onChange={(e) => setDay(Number(e.target.value))}
              onPointerMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                const nearest = Math.round(
                  ((e.clientX - rect.left) / rect.width) * (trend.length - 1),
                )
                setDay(Math.max(0, Math.min(trend.length - 1, nearest)))
              }}
            />
          </div>
          <footer>
            {since}
            <span>{until}</span>
          </footer>
        </>
      ) : (
        <p>Traffic trend unavailable.</p>
      )}
    </section>
  )
}
