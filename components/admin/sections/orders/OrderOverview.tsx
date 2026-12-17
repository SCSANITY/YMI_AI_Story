import {
  Archive,
  ArchiveRestore,
  ArrowUpCircle,
  AudioLines,
  BookCopy,
  Check,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  FileText,
  Hand,
  MessageCircle,
  Printer,
} from 'lucide-react'
import { attentionLabels, orderAttention, quantity, type Attention } from './attention'
import { EditionChips, orderTime } from './OrderBookDetails'
import type { ArchiveControl } from './OrderArchive'
import type { OrderRow } from './types'
import s from './Orders.module.css'

const icons = {
  due: ClipboardCheck,
  voice: AudioLines,
  manual: Hand,
  reply: MessageCircle,
  production: Clock3,
  upgrade: ArrowUpCircle,
}
export const tones = {
  due: s.red,
  voice: s.red,
  manual: s.purple,
  reply: s.blue,
  production: s.blue,
  upgrade: s.blue,
}
const shortDate = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Hong_Kong',
})

type Props = {
  archive?: ArchiveControl
  hidden: boolean
  className: string
  order: OrderRow
  now: number
  list: boolean
  attention?: Attention[]
  statusLabel: string
  customerName: string
  customerEmail: string
  dirty: boolean
  'aria-expanded': boolean
  onToggle: () => void
  onShowBooks: () => void
  onOpenProduction: (mode: 'pdf' | 'print') => void
}

export function OrderOverview(props: Props) {
  const { order, now, list, dirty, statusLabel, customerName, customerEmail } = props
  const attention = props.attention ?? orderAttention(order, now)
  const p = order.production_progress
  const id = order.display_id || order.order_id
  const date = new Date(order.created_at)
  const { archive } = props
  const selecting = archive?.selecting
  const ArchiveIcon = archive?.restore ? ArchiveRestore : Archive
  const action = archive?.restore ? 'Restore' : 'Archive'
  const control = archive && !selecting && (
    <button
      type="button"
      className={s.archiveAction}
      disabled={archive.disabled}
      title={action + ' order'}
      aria-label={action + ' ' + id}
      onClick={archive.activate}
    >
      <ArchiveIcon size={17} />
    </button>
  )
  const checkbox = selecting && (
    <label className={s.check}>
      <input
        type="checkbox"
        checked={archive.selected}
        disabled={archive.disabled}
        aria-label={'Select ' + id}
        onChange={archive.activate}
      />
    </label>
  )
  const identity = (
    <div className={s.identity}>
      <b title={id}>{id}</b>
      <time dateTime={order.created_at} title={orderTime(order.created_at)}>
        {Number.isFinite(date.getTime()) ? shortDate.format(date).replace(', ', ' · ') : 'Unavailable'}
      </time>
    </div>
  )
  const buyer = (
    <div className={s.buyer}>
      <b title={customerName}>{customerName}</b>
      <small title={customerEmail}>{customerEmail}</small>
    </div>
  )
  const stage = <span className={[s.stage, s[order.order_status || '']].join(' ')}>{statusLabel}</span>
  const books = (
    <div className={s.qty} inert={selecting || undefined}>
      <b>
        {quantity(order.books?.length ?? p.assetCount, 'book')} · {quantity(p.itemCount, 'copy', 'copies')}
      </b>
      <EditionChips compact books={order.books ?? []} onShowBooks={props.onShowBooks} />
    </div>
  )
  const flags = (
    <div className={s.flags}>
      {dirty && <span className={s.flag + ' ' + s.red}>Unsaved</span>}
      {attention.map((key) => {
        const Icon = icons[key]
        return (
          <span key={key} className={s.flag + ' ' + tones[key]}>
            <Icon size={14} />
            {attentionLabels[key]}
          </span>
        )
      })}
      {list && !attention.length && !dirty && <span className={s.none}>—</span>}
    </div>
  )
  function progress(mode: 'pdf' | 'print') {
    const print = mode === 'print',
      label = print ? 'Print' : 'PDF',
      Icon = print ? Printer : FileText
    const total = print ? p.printTotalCount : p.pdfTotalCount
    const n = print ? p.printReleasedCount : p.pdfReleasedCount
    const done = total > 0 && n === total
    return (
      <button
        type="button"
        className={s.progress + (done ? ' ' + s.done : '')}
        disabled={selecting || !total}
        onClick={() => props.onOpenProduction(mode)}
        aria-label={id + ' ' + label + ' ' + (total ? n + ' of ' + total + ' released' : 'not applicable')}
      >
        {!list && (
          <>
            <Icon size={14} />
            {label}
          </>
        )}
        {list && done && <Check size={13} />}
        <strong>{total ? n + '/' + total : '—'}</strong>
      </button>
    )
  }
  const open = !selecting && (
    <button
      type="button"
      className={s.open}
      aria-expanded={props['aria-expanded']}
      aria-label={'Open order ' + id}
      onClick={props.onToggle}
    >
      <ChevronRight size={18} />
    </button>
  )
  const metrics = (
    <div className={list ? s.lineMetrics : s.metrics}>
      {progress('pdf')}
      {progress('print')}
    </div>
  )
  return (
    <article
      hidden={props.hidden}
      className={[
        props.className,
        list ? s.line : s.ticket,
        selecting ? s.choosing : '',
        archive?.selected ? s.chosen : '',
      ].join(' ')}
    >
      {list ? (
        <>
          <div className={s.rowActions}>
            {control}
            {open}
          </div>
          <div className={s.rowId}>
            {checkbox}
            {identity}
          </div>
          {buyer}
          {books}
          {stage}
          {metrics}
          {flags}
        </>
      ) : (
        <>
          <div className={s.heading}>
            {checkbox}
            {identity}
            {stage}
            {control}
            {open}
          </div>
          <div className={s.person}>
            {buyer}
            <div className={s.bundle}>
              <BookCopy size={19} />
              {books}
            </div>
          </div>
          <div className={s.bottom}>
            {flags}
            {metrics}
          </div>
        </>
      )}
    </article>
  )
}
