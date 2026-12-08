'use client'
import Link, { useLinkStatus } from 'next/link'
import type { ComponentProps } from 'react'

function PendingHint() {
  const { pending } = useLinkStatus()
  return pending ? (
    <span className="aa-link-pending" role="status">
      <span className="sr-only">Loading</span>
    </span>
  ) : null
}

export function ReportLink({
  children,
  ...props
}: ComponentProps<typeof Link>) {
  return (
    <Link {...props}>
      {children}
      <PendingHint />
    </Link>
  )
}
