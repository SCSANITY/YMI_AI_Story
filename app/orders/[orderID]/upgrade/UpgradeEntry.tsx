'use client'

import { Clock3 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { OrderDetail } from '../orderDetailTypes'

export function ReviewClock({ deliveredAt }: { deliveredAt?: string }) {
  const [now, setNow] = useState<number | null>(null)
  const deadline = Date.parse(deliveredAt ?? '') + 48 * 3600000
  useEffect(() => {
    if (!Number.isFinite(deadline) || deadline <= Date.now()) return
    const timer = window.setInterval(() => {
      setNow(Date.now())
      if (deadline <= Date.now()) window.clearInterval(timer)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [deadline])
  if (!now || !(deadline > now)) return null
  const seconds = Math.ceil((deadline - now) / 1000)
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':')
  return <span className="inline-flex items-center gap-1 text-xs font-medium tabular-nums text-amber-800">
    <Clock3 size={14} aria-hidden /> Review time left {clock}
  </span>
}

export function UpgradeEntry({ entry }: { entry?: NonNullable<OrderDetail['upgrades']>[string] }) {
  if (!entry) return null
  return <>
    <button type="button" className="rounded-full border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-semibold text-orange-900 hover:bg-orange-100"
      onClick={() => window.location.assign(entry.href + '&from=order')}>
      {entry.resume ? 'Resume checkout' : 'Upgrade to Voice'} →
    </button>
    <ReviewClock deliveredAt={entry.deliveredAt} />
  </>
}
