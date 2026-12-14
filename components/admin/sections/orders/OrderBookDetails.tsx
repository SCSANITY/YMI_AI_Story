'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { AdminAnchoredPopover } from '@/components/admin/AdminAnchoredPopover'
import { ArrowUpRight, AudioLines, FileText, Printer, ReceiptText, BookOpen, ChevronDown, ChevronRight, Mail, Phone } from 'lucide-react'
import styles from './OrderDetails.module.css'
import receiptStyles from './BookReceipt.module.css'
import { formatPaidAmount } from '@/lib/order-upgrade-payment'
import { isPdfOnlyOrder, type OrderBook, type OrderRow } from './types'

export const editionName = { digital: 'PDF only', softcover: 'Softcover', basic: 'Hardcover', supreme: 'Hardcover + Voice' } as const

export function orderTime(value: string) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return 'Unavailable'
  return new Intl.DateTimeFormat('en-GB', {
    year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Hong_Kong',
  }).format(date) + ' HKT'
}

function BookLine({ book }: { book: OrderBook }) {
  return <li className="flex flex-wrap items-center gap-2 border-b border-[var(--admin-card-line)] py-2 last:border-0">
    {book.cover ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={book.cover} loading="lazy" alt="" className="h-10 w-10 rounded-lg object-cover" />
    ) : <BookOpen aria-hidden className="h-10 w-10 rounded-lg bg-[var(--admin-panel-2)] p-2" />}
    <div className="min-w-24 flex-1 text-sm"><strong>{book.title}</strong><div className="text-xs text-[var(--admin-muted)]">{book.personalisation && <>{book.personalisation} · </>}{book.edition ? editionName[book.edition] : 'Book'} × {book.quantity}</div></div>
  </li>
}

function PaymentReceipt({ book, original, payment }: {
  book: OrderBook
  original?: string | null
  payment: NonNullable<OrderBook['upgrade']>
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const pinned = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const id = useId()

  function dismiss() {
    clearTimeout(timer.current)
    pinned.current = false
    setOpen(false)
  }

  function reveal() {
    clearTimeout(timer.current)
    setOpen(true)
  }

  function leave() {
    if (!pinned.current) {
      clearTimeout(timer.current)
      timer.current = setTimeout(dismiss, 160)
    }
  }

  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    const element = panel.current
    const button = trigger.current
    if (!open || !element || !button) return
    element.showPopover?.()

    function position() {
      if (!element || !button) return
      const rect = button.getBoundingClientRect()
      element.style.left = Math.max(8, Math.min(innerWidth - element.offsetWidth - 8, rect.right - element.offsetWidth)) + 'px'
      const below = rect.bottom + 6
      element.style.top = (below + element.offsetHeight <= innerHeight - 6
        ? below : Math.max(6, rect.top - element.offsetHeight - 6)) + 'px'
    }
    function outside(event: PointerEvent) {
      if (!button?.contains(event.target as Node) && !element?.contains(event.target as Node)) dismiss()
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        dismiss()
      }
    }
    position()
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('resize', position)
    document.addEventListener('scroll', position, true)
    return () => {
      element.hidePopover?.()
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', position, true)
    }
  }, [open])

  return <>
    <button type="button" className={receiptStyles.icon} ref={trigger}
      aria-label={`Payment details for ${book.title}`} aria-expanded={open} aria-controls={open ? id : undefined}
      onPointerEnter={event => { if (event.pointerType === 'mouse') reveal() }}
      onPointerLeave={leave} onFocus={reveal} onBlur={dismiss}
      onClick={() => {
        if (pinned.current) dismiss()
        else { pinned.current = true; reveal() }
      }}><ReceiptText size={17} aria-hidden /></button>
    {open && <div className={receiptStyles.pop} popover="manual" ref={panel} id={id}
      role="region" aria-label="Upgrade payment details" onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={leave}>
      <strong>Upgrade payment</strong>
      <div className={receiptStyles.date}>{orderTime(payment.paidAt)}</div>
      <dl>
        <dt>Edition change</dt><dd>Hardcover → Hardcover + Voice</dd>
        {original && <><dt>Original transaction</dt><dd className={receiptStyles.reference}>{original}</dd></>}
        <dt>Upgrade transaction</dt><dd className={receiptStyles.reference}>{payment.reference}</dd>
      </dl>
    </div>}
  </>
}

function DetailBook({ book, orderId, original, now }: {
  book: OrderBook; orderId: string; original?: string | null; now: number
}) {
  const payment = book.upgrade
  function href(version: 'pdf' | 'print') {
    return '/admin/finals?' + new URLSearchParams({ job: book.finalJobId!, version, order: orderId, item: book.itemId })
  }
  return <li className={`${receiptStyles.card} ${payment ? receiptStyles.voice : receiptStyles.plain}`}>
    <div className={receiptStyles.top}>
      <div className={receiptStyles.cover}>
        {book.cover
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={book.cover} loading="lazy" alt="" />
          : <BookOpen size={24} aria-hidden />}
      </div>
      <div className={receiptStyles.identity}>
        <h4>{book.title}</h4>
        <div className={receiptStyles.meta}>{[book.personalisation, book.edition ? editionName[book.edition] : 'Book',
          `${book.quantity} ${book.quantity === 1 ? 'copy' : 'copies'}`].filter(Boolean).join(' · ')}</div>
        {(book.replyDueAt ?? Infinity) <= now && <small className="font-semibold text-amber-800">Reply check due</small>}
      </div>
    </div>
    {payment && <div className={receiptStyles.band}>
      <div className={receiptStyles.stage}>
        <span className={receiptStyles.stageIcon}><AudioLines size={18} aria-hidden /></span>
        <div><small>Voice upgrade</small><strong>{payment.stage}</strong></div>
      </div>
      <div className={receiptStyles.pay}>
        <div><small>Upgrade paid</small><b>{formatPaidAmount(payment)}</b></div>
        <PaymentReceipt book={book} payment={payment} original={original} />
      </div>
    </div>}
    <div className={receiptStyles.actions}>
      {book.finalJobId ? <>
        <a href={href('pdf')} aria-label={`Open PDF for ${book.title}`}><FileText size={14} />PDF <ArrowUpRight size={12} /></a>
        {book.physical && <a href={href('print')} aria-label={`Open Print for ${book.title}`}><Printer size={14} />Print <ArrowUpRight size={12} /></a>}
      </> : <span>{book.needsLineCheck ? 'Verify order line' : 'Final pending'}</span>}
    </div>
  </li>
}

export function EditionChips({ books, onShowBooks, insideDialog = false, compact = false }: { compact?: boolean; books: OrderBook[]; onShowBooks: () => void; insideDialog?: boolean }) {
  const [open, setOpen] = useState<OrderBook['edition']>(null)
  const anchor = useRef<HTMLButtonElement>(null)
  const group = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!insideDialog || !open) return
    function dismiss(event: PointerEvent) {
      if (!group.current?.contains(event.target as Node)) setOpen(null)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(null)
      anchor.current?.focus()
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape, true)
    }
  }, [insideDialog, open])
  const list = open && <>
    <strong className="px-2 text-sm">{editionName[open]}</strong>
    <ul className="px-2">{books.filter(b => b.edition === open).map(book => <BookLine key={book.itemId} book={book}/>)}</ul>
  </>
  return <div ref={group} className={compact ? "flex flex-wrap gap-x-2" : "flex flex-wrap gap-1.5"}>
    {(['digital','softcover','basic','supreme'] as const).map(type => {
      const rows = books.filter(book => book.edition === type)
      if (!rows.length) return null
      return <button type="button" key={type} aria-expanded={open === type} onClick={event => { anchor.current = event.currentTarget; onShowBooks(); setOpen(open === type ? null : type) }}
        className={compact ? "relative z-[2] hover:underline" : `inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${type === 'digital' ? 'bg-sky-100 text-sky-900' : type === 'basic' ? 'bg-[#F5E7D7] text-[#78512C]' : 'bg-[#EEE8F5] text-[#614877]'}`}>
        {editionName[type]} × {rows.reduce((n,b) => n+b.quantity,0)} {!compact && <ChevronDown size={12} /> }
      </button>
    })}
    {open && (insideDialog
      ? <div role="region" aria-label={editionName[open]} className={styles.editionPopover}>{list}</div>
      : <AdminAnchoredPopover anchorRef={anchor} onClose={() => setOpen(null)} ariaLabel={editionName[open]} zIndexClassName="z-[250]">{list}</AdminAnchoredPopover>)}
  </div>
}

export function BookAndShippingDetails({ order, now }: { order: OrderRow; now: number }) {
  const a = order.shipping_address ?? {}
  const recipient = [a.firstName, a.lastName].filter(Boolean).join(' ')
  const lines = [a.company, a.addressLine1, a.addressLine2, a.addressLine3,
    [a.city, a.region, a.zip].filter(Boolean).join(', '), a.country].filter(Boolean)
  return <div className={styles.spread}>
    <details open className={styles.books}>
      <summary><ChevronRight size={16}/>Books <span>· {order.books?.length ?? order.production_progress.assetCount}</span></summary>
      <ul>{order.books?.map(book => <DetailBook key={book.itemId} book={book} orderId={order.order_id} original={order.originalPaymentRef} now={now}/>)}</ul>
    </details>
    {!isPdfOnlyOrder(order) && <section className={styles.recipient}>
      <h3>Shipping details</h3>
      <address>
        {recipient && <strong>{recipient}</strong>}
        {lines.map((line,i) => <div key={i}>{line}</div>)}
        {!recipient && !lines.length && 'Shipping address unavailable'}
      </address>
      {(a.phone || a.recipientEmail) && <div className={styles.contacts}>
        {a.phone && <p><Phone size={14}/>{a.phone}</p>}
        {a.recipientEmail && <p><Mail size={14}/>{a.recipientEmail}</p>}
      </div>}
    </section>}
  </div>
}
