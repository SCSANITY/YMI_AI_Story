import { DailyTrend } from './DailyTrend'
import { Earth, FileText, MonitorSmartphone, Route } from 'lucide-react'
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
const breakdowns = {
  'Top markets': Earth,
  'Popular pages': FileText,
  'Traffic sources': Route,
  Devices: MonitorSmartphone,
}
const deviceColours = ['#a64d2c', '#e69b4d', '#997d9c', '#677b8b', '#b69e82']
function DeviceArc({ rows, total }: { rows: VisitMetricRow[]; total: number }) {
  const starts = [0]
  for (const row of rows) {
    starts.push(starts[starts.length - 1] + (row.visitors / total) * 100)
  }
  return (
    <div className="aa-device-arc" aria-hidden="true">
      <svg viewBox="0 0 220 168">
        {rows.map((row, i) => {
          const length = (row.visitors / total) * 100
          if (!length) return null
          const gap = rows.length > 1 ? Math.min(1.3, length / 3) : 0
          return (
            <path
              key={row.key}
              d="M 27.73 154.5 A 95 95 0 1 1 192.27 154.5"
              fill="none"
              strokeWidth="19"
              stroke={deviceColours[i % deviceColours.length]}
              pathLength="100"
              strokeDasharray={`${length - gap} 200`}
              strokeDashoffset={-starts[i]}
            />
          )
        })}
      </svg>
      <div>
        <small>Device total</small>
        <strong>{total.toLocaleString()}</strong>
      </div>
    </div>
  )
}

function Ranks({
  title,
  rows,
  unavailable,
}: {
  title: keyof typeof breakdowns
  rows: VisitMetricRow[]
  unavailable: boolean
}) {
  const Icon = breakdowns[title]
  const max = Math.max(1, ...rows.map((row) => row.visitors))
  const devices = title === 'Devices'
  const total = rows.reduce((sum, row) => sum + row.visitors, 0)
  return (
    <section className="aa-ranks">
      <header>
        <Icon aria-hidden="true" size={18} />
        <h2>{title}</h2>
        <small>Visitors</small>
      </header>
      {unavailable || !rows.length ? (
        <p>
          {unavailable ? 'Temporarily unavailable.' : 'No visits recorded.'}
        </p>
      ) : (
        <>
          {devices && total > 0 && <DeviceArc rows={rows} total={total} />}
          <ol>
            {rows.map((row, i) => (
              <li key={row.key} className={devices ? undefined : 'aa-rank-row'}>
                {devices && (
                  <i
                    className="aa-device-dot"
                    aria-hidden="true"
                    style={{
                      backgroundColor: deviceColours[i % deviceColours.length],
                    }}
                  />
                )}
                <span>
                  {title === 'Top markets' ? market(row.key) : row.key}
                </span>
                {!devices && (
                  <div className="aa-rank-track" aria-hidden="true">
                    <i style={{ width: (row.visitors / max) * 100 + '%' }} />
                  </div>
                )}
                <strong>{row.visitors.toLocaleString()}</strong>
                {devices && total > 0 && (
                  <small>
                    {((row.visitors / total) * 100).toLocaleString(undefined, {
                      maximumFractionDigits: 1,
                    })}
                    %
                  </small>
                )}
              </li>
            ))}
          </ol>
        </>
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
  const daily = !missing.includes('Traffic trend')
  const country = data.countries.find((row) => row.key !== 'Others')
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
        <DailyTrend
          key={data.since}
          trend={data.trend}
          since={data.since}
          until={data.until}
          available={daily}
        />
        {ranks(0)}
      </div>
      <div className="aa-aud-groups">
        {ranks(1)}
        {ranks(2)}
        {ranks(3)}
      </div>
      <p className="aa-footnote">
        Vercel Web Analytics · Production traffic after Analytics consent · UTC
        daily visitors. No historical backfill.
      </p>
    </>
  )
}
