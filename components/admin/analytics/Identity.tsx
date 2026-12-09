import Image from 'next/image'
import { useState } from 'react'
import { Copy, Check, UserRound, ChevronRight } from 'lucide-react'
import type { directoryPage } from '@/lib/admin-operational-analytics-reports'
export type Directory = Awaited<ReturnType<typeof directoryPage>>
export type Person = Directory['rows'][number]
export function Avatar({ person: p }: { person: Person }) {
  const [failed, fail] = useState(false)
  if (p.avatar && !failed)
    return (
      <Image
        unoptimized
        width={39}
        height={39}
        className="avatar"
        alt=""
        src={p.avatar}
        loading="lazy"
        onError={() => fail(true)}
      />
    )
  return (
    <span className={'avatar ' + (p.kind === 'Guest' ? 'guest' : '')}>
      {p.kind === 'Guest' ? (
        <UserRound />
      ) : (
        p.name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((n) => n[0])
          .join('')
      )}
    </span>
  )
}
export function IdentityKey({ p }: { p: Person }) {
  const [status, set] = useState('')
  const id = p.token.slice(0, 8)
  return (
    <button
      className="key"
      aria-label={'Copy ' + id}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(id)
          set('Copied')
        } catch {
          set('Copy failed')
        }
        setTimeout(() => set(''), 1500)
      }}
    >
      {id}
      {status === 'Copied' ? <Check /> : <Copy />}
      <span role="status" className={status === 'Copy failed' ? '' : 'sr-only'}>
        {status}
      </span>
    </button>
  )
}
export function PersonButton({ p, open }: { p: Person; open: () => void }) {
  return (
    <button className="person" onClick={open}>
      <Avatar person={p} />
      <span>
        <b>{p.name}</b>
        <small>
          {p.kind} · {p.token.slice(0, 8)}
        </small>
      </span>
      <ChevronRight />
    </button>
  )
}
