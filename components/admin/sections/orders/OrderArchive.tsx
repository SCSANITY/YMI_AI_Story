import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  CheckCircle2,
  FileText,
  Info,
  SquareCheckBig,
  X,
} from 'lucide-react'
import type { OrderRow } from './types'
import { quantity } from './attention'
import s from './Orders.module.css'

type Impact = { changed: number; kept: number; unfinished: number; confirmation: string }
type Target = Pick<OrderRow, 'order_id' | 'display_id'>
type Selection = { rows: Target[]; restore: boolean }
export type ArchiveControl = {
  restore: boolean
  disabled: boolean
  selecting: boolean
  selected: boolean
  activate: () => void
  onEditing: (id: string, busy: boolean) => void
}

async function request({ rows, restore }: Selection, confirmation: string | null, signal?: AbortSignal) {
  const response = await fetch('/api/admin/orders/archive', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ids: rows.map((row) => row.order_id),
      action: restore ? 'restore' : 'archive',
      confirmation,
    }),
  })
  if (response.status === 409) throw new Error('changed')
  if (!response.ok) throw new Error()
  const result = await response.json()
  if (
    result?.applied !== (confirmation !== null) ||
    ![result.changed, result.kept, result.unfinished].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    typeof result.confirmation !== 'string' ||
    !/^[a-f0-9]{32}$/.test(result.confirmation) ||
    (confirmation && result.confirmation !== confirmation)
  )
    throw new Error()
  return result as Impact
}

function ArchiveDialog({
  selection,
  close,
  done,
}: {
  selection: Selection
  close: () => void
  done: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [impact, setImpact] = useState<Impact | null>(null)
  const [failure, fail] = useState('')
  const [saving, save] = useState(false)
  const { rows, restore } = selection
  const Icon = restore ? ArchiveRestore : Archive
  const action = restore ? 'Restore' : 'Archive'
  const stale = 'These orders or their linked jobs changed. Close and refresh before trying again.'
  useLayoutEffect(() => {
    const el = dialog.current!
    const controller = new AbortController()
    el.showModal()
    request(selection, null, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setImpact(data)
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          fail(e.message === 'changed' ? stale : 'Could not check these orders. Close and try again.')
      })
    return () => {
      controller.abort()
      el.close()
    }
  }, [selection])

  async function submit() {
    if (!impact || saving || failure) return
    save(true)
    try {
      await request(selection, impact.confirmation)
      done()
    } catch (e) {
      fail(
        e instanceof Error && e.message === 'changed'
          ? stale
          : 'Could not confirm the result. Refresh orders before trying again.',
      )
      save(false)
    }
  }

  return (
    <dialog
      className={s.archiveDialog}
      ref={dialog}
      aria-labelledby="archiveQuestion"
      onCancel={(e) => {
        e.preventDefault()
        if (!saving) close()
      }}
    >
      <div className={s.mark}>
        <Icon size={22} />
      </div>
      <h2 id="archiveQuestion">
        {action} {quantity(rows.length, 'order')}?
      </h2>
      <div className={s.tags}>
        {rows.map((row) => (
          <b key={row.order_id}>{row.display_id || row.order_id}</b>
        ))}
      </div>
      {failure ? (
        <p role="alert">{failure}</p>
      ) : !impact ? (
        <p role="status">Checking linked orders and Final jobs…</p>
      ) : (
        <>
          {!restore && impact.unfinished > 0 && (
            <div className={s.warning}>
              <AlertTriangle size={17} />
              <div>
                <b>{quantity(impact.unfinished, 'unfinished order')}</b>
                <div>Processing and automated emails will continue.</div>
              </div>
            </div>
          )}
          <div className={s.impact} role="status">
            <div>
              <FileText size={17} />
              {impact.changed
                ? quantity(impact.changed, 'Final job') +
                  ' will ' +
                  (restore ? 'return to' : 'leave') +
                  ' Final Review.'
                : 'No change to Final Review.'}
            </div>
            {impact.kept > 0 && (
              <div>
                <Info size={17} />
                {quantity(impact.kept, 'shared job')} will stay visible for{' '}
                {impact.kept === 1 ? 'another order' : 'other orders'}.
              </div>
            )}
          </div>
          <p>
            {restore
              ? 'Orders will return to the groups for their current status.'
              : 'You can restore these orders from Archived.'}{' '}
            This action won’t change customer order status or send an email.
          </p>
        </>
      )}
      <footer>
        <button type="button" className={s.back} disabled={saving} onClick={close}>
          {failure ? 'Close' : 'Cancel'}
        </button>
        {!failure && (
          <button type="button" className={s.primary} disabled={!impact || saving} onClick={submit}>
            <Icon size={17} />
            {saving ? 'Saving…' : action}
          </button>
        )}
      </footer>
    </dialog>
  )
}

export function useOrderArchive(
  rows: OrderRow[],
  restore: boolean,
  blocked: boolean,
  onApplied: (ids: Set<string>) => void,
  onView: () => void,
) {
  const [selection, setSelection] = useState<Selection | null>(null)
  const [picked, pick] = useState<Set<string> | null>(null)
  const [editing, setEditing] = useState<Set<string>>(() => new Set())
  const [notice, notify] = useState('')
  const select = useRef<HTMLButtonElement>(null)
  const all = useRef<HTMLInputElement>(null)
  const selecting = !!picked
  const targets = rows.filter((row) => picked?.has(row.order_id))
  const disabled = blocked || editing.size > 0
  const action = restore ? 'Restore' : 'Archive'
  const Icon = restore ? ArchiveRestore : Archive
  const clear = useCallback(() => {
    pick(null)
    notify('')
  }, [])
  const onEditing = useCallback((id: string, busy: boolean) => {
    setEditing((prev) => {
      if (prev.has(id) === busy) return prev
      const next = new Set(prev)
      if (busy) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const cancel = useCallback(() => {
    pick(null)
    requestAnimationFrame(() => select.current?.focus({ preventScroll: true }))
  }, [])
  useEffect(() => {
    if (!selecting || selection) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [selecting, selection, cancel])
  useEffect(() => {
    if (all.current) all.current.indeterminate = targets.length > 0 && targets.length < rows.length
  }, [targets.length, rows.length, selecting])

  function control(row: OrderRow): ArchiveControl {
    const id = row.order_id
    return {
      restore,
      disabled,
      selecting,
      selected: !!picked?.has(id),
      onEditing,
      activate() {
        if (disabled) return
        if (!picked) {
          setSelection({ rows: [row], restore })
          return
        }
        const next = new Set(picked)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        pick(next)
      },
    }
  }
  return {
    control,
    clear,
    select: !selecting && (
      <button
        ref={select}
        type="button"
        className={s.select}
        disabled={disabled || !rows.length}
        onClick={() => {
          notify('')
          pick(new Set())
          requestAnimationFrame(() => all.current?.focus())
        }}
      >
        <SquareCheckBig size={16} />
        Select
      </button>
    ),
    panel: (
      <>
        {editing.size > 0 && <p className={s.notice}>Finish editing before archiving orders.</p>}
        {selecting && (
          <div className={s.batch}>
            <label>
              <input
                ref={all}
                type="checkbox"
                disabled={disabled || !rows.length}
                checked={!!rows.length && targets.length === rows.length}
                onChange={(e) => pick(new Set(e.target.checked ? rows.map((row) => row.order_id) : []))}
              />
              Select visible
            </label>
            <div className={s.tools}>
              <button type="button" className={s.cancel} onClick={cancel}>
                Cancel
              </button>
              <button
                type="button"
                className={s.retry}
                disabled={disabled || !targets.length}
                onClick={() => setSelection({ rows: targets, restore })}
              >
                <Icon size={16} />
                {action} ({targets.length})
              </button>
            </div>
          </div>
        )}
        {selection && (
          <ArchiveDialog
            selection={selection}
            close={() => setSelection(null)}
            done={() => {
              setSelection(null)
              pick(null)
              notify(
                quantity(selection.rows.length, 'order') + (selection.restore ? ' restored' : ' archived'),
              )
              onApplied(new Set(selection.rows.map((row) => row.order_id)))
            }}
          />
        )}
        {notice && (
          <div className={s.receipt} role="status">
            <CheckCircle2 size={17} />
            {notice}
            <button type="button" onClick={onView}>
              {restore ? 'Active orders' : 'View archived'}
            </button>
            <button type="button" aria-label="Dismiss" onClick={() => notify('')}>
              <X size={16} />
            </button>
          </div>
        )}
      </>
    ),
  }
}
