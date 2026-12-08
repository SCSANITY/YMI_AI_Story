'use client'
import { useState } from 'react'
import type {
  AudienceAnalyticsData,
  VisitMetricRow,
} from '@/lib/admin-audience-analytics'
const countries = new Intl.DisplayNames(['en'], { type: 'region' })
function market(key: string) {
  return /^[A-Z]{2}$/.test(key)
    ? countries.of(key) || key
    : key === 'Others'
      ? 'Other markets'
      : key
}
function Ranks({
  title,
  rows,
  unavailable,
}: {
  title: string
  rows: VisitMetricRow[]
  unavailable: boolean
}) {
  const max = Math.max(1, ...rows.map((row) => row.visitors))
  return (
    <section className="aa-ranks">
      <h2>{title}</h2>
      {unavailable ? (
        <p>Temporarily unavailable.</p>
      ) : rows.length === 0 ? (
        <p>No visits recorded.</p>
      ) : (
        <ol>
          {rows.map((row) => (
            <li key={row.key}>
              <div>
                {title === 'Top markets' ? market(row.key) : row.key}
                <strong>{row.visitors.toLocaleString()}</strong>
              </div>
              <div className="aa-track">
                <i style={{ width: (row.visitors / max) * 100 + '%' }} />
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
export function AudiencePanel({
  data,
  missing,
}: {
  data: AudienceAnalyticsData
  missing: string[]
}) {
  const [day, setDay] = useState(data.trend.length - 1)
  const daily = !missing.includes('Traffic trend')
  const country = data.countries.find((row) => row.key !== 'Others')
  const max = Math.max(1, ...data.trend.map((row) => row.pageviews))
  const point = (i: number) => [
    (i / Math.max(1, data.trend.length - 1)) * 600,
    110 - (data.trend[i].pageviews / max) * 102,
  ]
  const points = data.trend.map((_, i) => point(i).join(',')).join(' ')
  const cards = [
    ['Visitors', daily ? data.visitors.toLocaleString() : '—'],
    ['Page views', daily ? data.pageviews.toLocaleString() : '—'],
    [
      'Views per visitor',
      daily && data.visitors ? data.viewsPerVisitor.toFixed(1) : '—',
    ],
    ['Leading market', country ? market(country.key) : '—'],
  ]
  const groups = [
    ['Top markets', 'Markets', data.countries],
    ['Popular pages', 'Pages', data.pages],
    ['Traffic sources', 'Sources', data.referrers],
    ['Devices', 'Devices', data.devices],
  ] as const
  const ranks = (i: number) => (
    <Ranks
      key={groups[i][0]}
      title={groups[i][0]}
      rows={groups[i][2]}
      unavailable={missing.includes(groups[i][1])}
    />
  )
  const total = data.devices.reduce((n, r) => n + r.visitors, 0)
  const device = data.devices[0]
  return (
    <>
      <section className="aa-hero aud">
        <time>
          {data.since} – {data.until} · UTC
        </time>
        <h2>
          Audience <em>analytics</em>
        </h2>
        <div className="aa-kpis aud-kpis">
          {cards.map(([name, value]) => (
            <div key={name}>
              <span>{name}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
      </section>
      {missing.length > 0 && (
        <p role="status">Temporarily unavailable · {missing.join(', ')}</p>
      )}
      <div className="aa-aud-main">
        <section className="aa-trend">
          <header>
            <h2>Daily page views</h2>
            {daily && day >= 0 && (
              <output>
                {data.trend[day].key} · {data.trend[day].pageviews} views
              </output>
            )}
          </header>
          {daily && day >= 0 ? (
            <>
              <div className="aa-plot">
                <svg
                  role="img"
                  aria-label="Daily page views trend"
                  viewBox="0 0 600 118"
                  preserveAspectRatio="none"
                >
                  <polygon
                    points={'0,118 ' + points + ' 600,118'}
                    fill="#faac6a24"
                  />
                  <polyline
                    points={points}
                    fill="none"
                    stroke="#ffbc83"
                    strokeWidth="2.5"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                <input
                  type="range"
                  aria-label="Inspect daily page views"
                  aria-valuetext={
                    data.trend[day].key +
                    ' · ' +
                    data.trend[day].pageviews +
                    ' page views'
                  }
                  min="0"
                  max={data.trend.length - 1}
                  value={day}
                  onChange={(e) => setDay(Number(e.target.value))}
                  onPointerMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect()
                    const nearest = Math.round(
                      ((e.clientX - rect.left) / rect.width) *
                        (data.trend.length - 1),
                    )
                    setDay(
                      Math.max(0, Math.min(data.trend.length - 1, nearest)),
                    )
                  }}
                />
              </div>
              <footer>
                {data.since}
                <span>{data.until}</span>
              </footer>
            </>
          ) : (
            <p>Traffic trend unavailable.</p>
          )}
        </section>
        {ranks(0)}
      </div>
      <div className="aa-aud-groups">
        {ranks(1)}
        {ranks(2)}
        <div className="aa-devices">
          {device && total > 0 && (
            <div
              className="aa-ring"
              style={{
                background:
                  'conic-gradient(#bc7846 ' +
                  (device.visitors / total) * 100 +
                  '%, #e6d8c9 0)',
              }}
            >
              <span>
                {Math.round((device.visitors / total) * 100)}%
                <small>{device.key}</small>
              </span>
            </div>
          )}
          {ranks(3)}
        </div>
      </div>
      <p className="aa-footnote">
        Vercel Web Analytics · Production traffic after Analytics consent · UTC
        daily visitors. No historical backfill.
      </p>
    </>
  )
}
