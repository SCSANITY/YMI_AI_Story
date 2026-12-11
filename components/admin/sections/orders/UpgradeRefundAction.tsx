'use client'

import { useRef, useState, type FormEvent } from 'react'
import { Ellipsis } from 'lucide-react'
import { fromMinorUnit, toMinorUnit } from '@/lib/locale-pricing'
import { formatPaidAmount, type PaidAmount } from '@/lib/order-upgrade-payment'

type Props = {
  payment: PaidAmount
  paymentReference: string
  bookTitle: string
  releasedForPrint: boolean
  onRecord: (refund: { reference: string; minor: number }) => Promise<void>
}

export function UpgradeRefundAction({ payment, paymentReference, bookTitle, releasedForPrint, onRecord }: Props) {
  const [open, setOpen] = useState(false)
  const [partial, setPartial] = useState(false)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [savedReference, setSavedReference] = useState<string | null>(null)
  const recorded = savedReference === paymentReference
  const disclosure = useRef<HTMLDetailsElement>(null)
  const submitLock = useRef(false)
  const step = fromMinorUnit(1, payment.currency)
  const fullAmount = fromMinorUnit(payment.minor, payment.currency)

  function closeForm() {
    setOpen(false)
    requestAnimationFrame(() => disclosure.current?.querySelector('summary')?.focus())
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (recorded || submitLock.current) return
    const data = new FormData(event.currentTarget)
    const reference = String(data.get('reference') ?? '').trim()
    const minor = partial ? toMinorUnit(Number(data.get('amount')), payment.currency) : payment.minor
    if (!reference || !Number.isSafeInteger(minor) || minor <= 0 || minor > payment.minor || (partial && minor === payment.minor)) {
      setFeedback('Check the refund reference and amount.')
      return
    }
    submitLock.current = true
    setSaving(true)
    setFeedback('')
    try {
      await onRecord({ reference, minor })
      setSavedReference(paymentReference)
      setFeedback('Refund recorded.')
      closeForm()
    } catch {
      setFeedback('Could not confirm the record. Check the transaction before retrying.')
    } finally {
      submitLock.current = false
      setSaving(false)
    }
  }

  return <div className="relative text-sm text-[var(--admin-page-ink)]">
    {!recorded && payment.minor > 0 && <details ref={disclosure} className="relative ml-auto w-fit" onKeyDown={event => {
      if (event.key === 'Escape' && disclosure.current?.open) {
        event.stopPropagation()
        disclosure.current.open = false
        disclosure.current.querySelector('summary')?.focus()
      }
    }}>
      <summary className="flex h-9 w-9 cursor-pointer list-none items-center justify-center rounded-lg text-[var(--admin-muted)] hover:bg-[var(--admin-panel-2)]" aria-label={'More upgrade actions for ' + bookTitle}><Ellipsis size={18}/></summary>
      <button type="button" className="absolute right-0 z-10 whitespace-nowrap rounded-lg border border-[var(--admin-card-line)] bg-[var(--admin-card)] px-3 py-2 shadow" onClick={() => {
        if (disclosure.current) disclosure.current.open = false
        setPartial(false)
        setFeedback('')
        setOpen(true)
      }}>Record refund</button>
    </details>}
    {open && !recorded && <form className="mt-2 grid gap-3 rounded-xl border border-[var(--admin-card-line)] p-4" onSubmit={submit} aria-label="Record refund">
      <strong>Record refund · {bookTitle}</strong>
      <p>Record a refund already issued in Stripe.</p>
      <p className="break-all">{paymentReference} · Paid {formatPaidAmount(payment)}</p>
      <label>Refund type <select autoFocus disabled={saving} value={partial ? 'partial' : 'full'} onChange={event => setPartial(event.target.value === 'partial')}>
        <option value="full">Full upgrade refund</option>
        {payment.minor > 1 && <option value="partial">Partial refund</option>}
      </select></label>
      <label>Refund amount ({payment.currency}) <input key={String(partial)} type="number" name="amount" required disabled={saving}
        step={step} min={step} max={partial ? fromMinorUnit(payment.minor - 1, payment.currency) : fullAmount}
        readOnly={!partial} defaultValue={partial ? '' : fullAmount}/></label>
      <label>Stripe refund reference <input name="reference" pattern="re_[A-Za-z0-9]+" maxLength={255} required disabled={saving} placeholder="re_…"/></label>
      <p>{partial ? 'This book keeps its edition and production status.' : releasedForPrint ? 'Print was already released. Follow up with production.' : 'Print release for this book will pause until the team confirms the edition and proof.'}</p>
      <div className="flex justify-end gap-3"><button type="button" disabled={saving} onClick={closeForm}>Cancel</button>
        <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save record'}</button></div>
    </form>}
    <p role="status">{feedback}</p>
  </div>
}
