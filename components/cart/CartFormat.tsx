'use client'

import Image from 'next/image'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AudioLines, BookOpen, ChevronDown, FileText, LoaderCircle, X } from 'lucide-react'
import { Button } from '@/components/Button'
import { EDITION_DEFINITIONS } from '@/components/personalize/product/edition-definitions'
import { getUiMessage as t } from '@/lib/i18n-messages'
import { formatDisplayCurrency } from '@/lib/locale-pricing'
import { normalizePurchasePackageType, type PurchasePackageType } from '@/lib/purchase-configuration'
import type { CartItem, DisplayCurrency } from '@/types'
import css from './CartFormat.module.css'

const formats = [
  { id: 'digital' as const, name: 'PDF only', img: '/customize-product/v3/personalized-pdf.webp', hint: 'Digital copy by email', icon: FileText },
  ...EDITION_DEFINITIONS.map(e => ({
    id: e.type, name: t(e.nameKey), img: e.previewOptionImage,
    hint: e.type === 'basic' ? 'Printed book + PDF' : 'Printed book + PDF · Record after purchase',
    icon: e.type === 'basic' ? BookOpen : AudioLines,
  })),
]

function FormatDialog({ anchor, close, title, children }: {
  anchor?: HTMLButtonElement | null; close: () => void; title: string; children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    const previous = document.body.style.overflow
    function place() {
      if (!anchor || window.innerWidth < 640) return
      const rect = anchor.getBoundingClientRect()
      const height = dialog.offsetHeight
      let y = rect.bottom + 8
      if (y + height > window.innerHeight - 12 && rect.top > height + 15) y = rect.top - height - 8
      dialog.style.setProperty('--left', Math.max(12, Math.min(rect.left, innerWidth - dialog.offsetWidth - 12)) + 'px')
      dialog.style.setProperty('--top', Math.max(12, Math.min(y, innerHeight - height - 12)) + 'px')
    }
    document.body.style.overflow = 'hidden'
    dialog.showModal()
    place()
    dialog.querySelector<HTMLElement>('[aria-selected=true],[data-initial]')?.focus({ preventScroll: true })
    window.addEventListener('resize', place)
    const observer = new ResizeObserver(place)
    observer.observe(dialog)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      document.body.style.overflow = previous
      dialog.close()
      anchor?.focus({ preventScroll: true })
    }
  }, [anchor])

  return <dialog ref={ref} className={css.sheet} data-anchored={!!anchor} aria-label={title}
    onCancel={e => { e.preventDefault(); close() }}
    onClick={e => {
      if (e.target !== e.currentTarget) return
      const r = e.currentTarget.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close()
    }}>
    <div className={css.top}><h2>{title}</h2>
      <button type="button" className={css.close} aria-label="Close" onClick={close}><X size={18} /></button>
    </div>
    {children}
  </dialog>
}

// Prompt only after the server finds a still-bound payment session.
export function useFormatConfirmation(owner?: unknown) {
  const [question, setQuestion] = useState<{ owner: unknown; format: PurchasePackageType } | null>(null)
  const target = question && question.owner === owner ? question.format : null
  const pending = useRef<((confirmed: boolean) => void) | null>(null)
  useEffect(() => () => { pending.current?.(false); pending.current = null }, [owner])
  const ask = useCallback((format: PurchasePackageType) => new Promise<boolean>(resolve => {
    pending.current?.(false)
    pending.current = resolve
    setQuestion({ owner, format })
  }), [owner])
  const finish = (answer: boolean) => {
    pending.current?.(answer)
    pending.current = null
    setQuestion(null)
  }
  const confirmation = target && <FormatDialog title="Update your checkout?" close={() => finish(false)}>
    <div className={css.confirm}>
      <p>Switching to {formats.find(x => x.id === target)?.name} will close the old payment link. Review the new total at checkout before paying.</p>
      <Button type="button" onClick={() => finish(true)}>Close link &amp; switch</Button>
      <Button type="button" variant="outline" data-initial onClick={() => finish(false)}>Keep current format</Button>
    </div>
  </FormatDialog>
  return { ask, confirmation }
}

export function CartFormat({ item, currency, disabled, busy, onChange }: {
  item: CartItem; currency: DisplayCurrency; disabled: boolean; busy: boolean
  onChange: (item: CartItem, next: PurchasePackageType) => void
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const pricing = item.book.packagePricing
  const current = normalizePurchasePackageType(item.personalization?.bookType)
  const active = formats.find(x => x.id === current)
  if (!active) return null
  if (!pricing || !item.creationId || !item.personalization?.previewJobId) return <span className="text-sm">{active.name}</span>
  const Icon = busy ? LoaderCircle : active.icon
  const count = item.quantity ?? 1
  const child = item.personalization.childName
  const close = () => setAnchor(null)
  return <>
    <button type="button" className={css.trigger} aria-label={'Change format for ' + (child || item.book.title) + ', ' + active.name}
      aria-busy={busy} title={busy ? 'Saving your format…' : undefined}
      aria-expanded={!!anchor} aria-haspopup="dialog" aria-disabled={disabled} onClick={event => !disabled && setAnchor(event.currentTarget)}>
      <Icon size={15} className={busy ? 'animate-spin' : ''}/><span>{active.name}</span><ChevronDown size={14}/>
    </button>
    {anchor && <FormatDialog title="Choose a format" anchor={anchor} close={close}>
      <p className={css.legend}>{child ? child + '’s book · ' : ''}Price per copy{count > 1 ? ' · Changes all ' + count + ' copies' : ''}</p>
      <div role="listbox" aria-label="Available formats" className={css.options} onKeyDown={e => {
        const list = Array.from(e.currentTarget.querySelectorAll('button'))
        const i = list.findIndex(button => button === document.activeElement)
        const next: Record<string, number> = { ArrowDown: (i + 1) % list.length, ArrowUp: (i + list.length - 1) % list.length, Home: 0, End: list.length - 1 }
        if (Object.hasOwn(next, e.key)) {
          e.preventDefault()
          list.forEach((button, k) => { button.tabIndex = k === next[e.key] ? 0 : -1 })
          list[next[e.key]].focus()
        }
      }}>
        {formats.map(x => {
          const price = pricing[x.id]
          if (!price) return null
          const selected = current === x.id
          return <button type="button" key={x.id} role="option" aria-selected={selected} tabIndex={selected ? 0 : -1}
            onClick={() => { close(); if (!selected && !disabled) onChange(item, x.id) }}>
            <Image alt="" src={x.img} width={48} height={48} sizes="48px"/>
            <span className={css.text}><strong>{x.name}</strong><small>{x.hint}</small></span>
            <span className={css.price}>{price.salePriceUsd != null && <s>{formatDisplayCurrency(price.listPriceUsd, currency)}</s>}
              {formatDisplayCurrency(price.effectivePriceUsd, currency)}</span>
            <span className={css.dot} aria-hidden="true"/>
          </button>
        })}
      </div>
    </FormatDialog>}
  </>
}
