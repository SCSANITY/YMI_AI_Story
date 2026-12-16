'use client'

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { BookRemoval } from '@/lib/book-removal'
import css from './BookRemoval.module.css'

function RemovalDialog({ action, count, finish }: { action: BookRemoval; count: number; finish: (ok: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const checkout = action === 'return'
  useLayoutEffect(() => {
    const el = dialog.current!
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    el.showModal()
    el.querySelector('button')?.focus({ preventScroll: true })
    return () => {
      el.close()
      document.body.style.overflow = previous
    }
  }, [])
  return <dialog className={css.prompt} ref={dialog} aria-labelledby="book-removal-title"
    aria-describedby="book-removal-detail" onCancel={e => { e.preventDefault(); finish(false) }}>
    <h2 className="font-title text-2xl" id="book-removal-title">
      {checkout && count > 1 ? `Move these ${count} books back to your cart?` : checkout ? 'Move this book back to your cart?' : 'Remove this book from your cart?'}
    </h2>
    <p id="book-removal-detail">This will close the current payment link for this order. {checkout && count > 1
      ? 'Your books and personalizations will stay in your cart.' : checkout
      ? 'Your book and personalization will stay in your cart.'
      : 'Your personalized story will be saved.'}</p>
    <button type="button" className={css.keep} onClick={() => finish(false)}>
      {checkout ? 'Keep in checkout' : 'Keep in cart'}
    </button>
    <button type="button" className={css.move} onClick={() => finish(true)}>
      {checkout ? 'Close link & move to cart' : 'Close link & remove'}
    </button>
  </dialog>
}

export function useRemovalConfirmation(action: BookRemoval, scope: unknown) {
  const [question, setQuestion] = useState<{ scope: unknown; count: number; action: BookRemoval } | null>(null)
  const pending = useRef<((confirmed: boolean) => void) | null>(null)
  useLayoutEffect(() => () => { pending.current?.(false); pending.current = null }, [scope])
  const confirmRemoval = useCallback((choice: BookRemoval = action, count = 1) => new Promise<boolean>(resolve => {
    pending.current?.(false)
    pending.current = resolve
    setQuestion({ scope, count, action: choice })
  }), [scope, action])
  const finish = useCallback((answer: boolean) => {
    pending.current?.(answer)
    pending.current = null
    setQuestion(null)
  }, [])
  const removalDialog = question && question.scope === scope && <RemovalDialog count={question.count} action={question.action} finish={finish} />
  return { confirmRemoval, removalDialog, finish }
}
