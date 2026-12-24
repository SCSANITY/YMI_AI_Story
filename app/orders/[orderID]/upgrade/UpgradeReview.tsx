'use client'

import Image from 'next/image'
import { CreationCover } from '@/components/CreationCover'
import { useEffect, useRef, useState } from 'react'
import { formatMajorCurrencyValue, fromMinorUnit, SUPPORTED_CHECKOUT_CURRENCIES, type CheckoutCurrency } from '@/lib/locale-pricing'
import { isUuid } from '@/lib/validators'
import { ReviewClock } from './UpgradeEntry'
import styles from './upgrade.module.css'

type Access = { itemId: string; grant: string; fromOrder: boolean; returning: boolean }
type Quote = {
  quantity: number; currency: CheckoutCurrency; totalMinor: number; unitHkdMinor: number
  version?: string; attempt?: string | null
}
type Book = {
  status: 'available'; title: string; cover: string | null; original: boolean
  quote: Quote; deliveredAt: string
} | { status: 'paid'; quote: Quote }
type View = Book | { status: 'loading' | 'unavailable' | 'invalid' | 'error' | 'pending' }

function readAccess(orderId: string): Access | null {
  const url = new URL(location.href)
  const hash = new URLSearchParams(url.hash.slice(1))
  const itemId = hash.get('item') ?? url.searchParams.get('item')
  const key = 'upgrade:' + orderId + ':' + itemId
  if (url.hash) {
    url.hash = ''
    url.search = ''
    if (isUuid(itemId)) url.searchParams.set('item', itemId)
    history.replaceState(history.state, '', url)
    sessionStorage.removeItem(key)
    if (hash.get('grant')) sessionStorage.setItem(key, hash.toString())
  }
  if (!isUuid(itemId)) return null
  const stored = new URLSearchParams(sessionStorage.getItem(key) ?? '')
  const grant = stored.get('grant')
  if (!grant || stored.get('item') !== itemId) return null
  return { itemId, grant, fromOrder: stored.get('from') === 'order', returning: url.searchParams.get('result') === 'success' }
}

async function request(orderId: string, access: Access, action: string, fields: Record<string, unknown> = {}, signal?: AbortSignal) {
  const response = await fetch('/api/orders/' + orderId + '/upgrade', {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ action, itemId: access.itemId, grant: access.grant, ...fields }),
  })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error)
  return body
}

export function UpgradeReview({ orderId }: { orderId: string }) {
  const [access, setAccess] = useState<Access | null>(null)
  const [view, setView] = useState<View>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const credentials = readAccess(orderId)
      setAccess(credentials)
      if (!credentials) return setView({ status: 'invalid' })
      const result = await request(orderId, credentials, 'review', {}, controller.signal)
      if (controller.signal.aborted) return
      // A browser redirect alone cannot confirm a payment.
      setView(credentials.returning && result.status !== 'paid' ? { status: 'pending' } : result)
    }
    load().catch(error => {
      if (!controller.signal.aborted) setView({ status: ['forbidden', 'proof_changed'].includes(error.message) ? 'invalid' : 'error' })
    })
    return () => controller.abort()
  }, [orderId, refresh])

  function reload() {
    setView({ status: 'loading' })
    setRefresh(value => value + 1)
  }

  async function act(action: 'quote' | 'start' | 'cancel', currency?: string) {
    if (busy || !access || view.status !== 'available') return
    setBusy(true)
    try {
      const quote = view.quote
      const result = await request(orderId, access, action, {
        currency: currency ?? quote.currency, version: quote.version, attempt: quote.attempt,
      })
      if (action === 'start') {
        location.assign(result.url)
        return
      }
      if (action === 'cancel') reload()
      else setView({ ...view, quote: result.quote, deliveredAt: result.deliveredAt })
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'payment_unresolved') setView({ status: 'pending' })
      else if (['checkout_expired', 'checkout_changed', 'cancel_checkout_first', 'quote_changed', 'upgrade_unavailable'].includes(code)) reload()
      else setView({ status: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const book = 'quote' in view ? view : null
  const paid = book?.status === 'paid'
  const quote = book?.quote
  const message = {
    loading: 'Checking your book…', pending: 'Confirming your payment',
    error: 'We couldn’t check your upgrade.', invalid: 'Please reopen your upgrade link.',
    unavailable: 'This upgrade is no longer available.',
  }
  return <div className={styles.page}>
    <header><Image src="/logo.webp" width={48} height={48} alt="YMI Story" />Voice upgrade</header>
    <main>
      <nav>{access?.fromOrder && <a href={'/orders/' + orderId}>← Back to order</a>}</nav>
      {!('quote' in view) ? <section className={styles.status} role="status">
        <h1>{message[view.status]}</h1>
        {view.status === 'invalid' && <p>Use the latest PDF delivery email or open your order again.</p>}
        {view.status === 'unavailable' && <p>The upgrade window may have ended or printing may have started. Contact <a href="mailto:admin@ymistory.com">admin@ymistory.com</a> for help.</p>}
        {view.status === 'pending' && <p>Please wait for your confirmation email before trying another payment.</p>}
        {(view.status === 'pending' || view.status === 'error') && <button className={styles.primary} onClick={reload}>Check again</button>}
      </section> : book && quote && <div className={styles.grid}>
        <figure>
          <Image src="/customize-product/v1/preview-book-type-hardcover-voice.png" alt="A sound button on a sample Voice spread" fill sizes="(max-width:850px) 100vw, 530px" />
          <figcaption>A familiar voice at every turn.<small>Hardcover + Voice · Sample spread</small></figcaption>
        </figure>
        <section>
          <div className={styles.row}><strong className={styles.label}>Hardcover + Voice</strong>
            {book.status === 'available' && <ReviewClock deliveredAt={book.deliveredAt} />}</div>
          <h1>{paid ? 'Your Voice upgrade is confirmed.' : <>Your story, <em>in your voice.</em></>}</h1>
          <p>{paid ? 'We’ll add sound buttons and send you a new PDF to review before printing.' :
            <>Let them hear you read, even when you’re far away. Each spread has a sound button that plays your narration.
              {book.status === 'available' && !book.original && ' You can also record a personal message.'}</>}</p>
          <div className={styles.panel} aria-busy={busy}>
            <div className={styles.book}>
              {book.status === 'available' && book.cover && (
                <span data-cover-slot="" className={styles.cover}>
                  <CreationCover enabled={!book.original}>
                    <Image unoptimized src={book.cover} alt="" width={65} height={65} />
                  </CreationCover>
                </span>
              )}
              <div>
                <strong>{book.status === 'paid' ? 'Hardcover + Voice' : book.title}</strong>
                <small>{quote.quantity} {quote.quantity === 1 ? 'copy' : 'copies'}
                  {book.status === 'available' && <> · {book.original ? 'Original' : 'Personalised'} · Hardcover → Hardcover + Voice</>}
                </small>
              </div>
            </div>
            <div className={styles.row}>
              <div><strong>{paid ? 'Upgrade paid' : 'Upgrade total'}</strong>
                <small>HK${quote.unitHkdMinor / 100} × {quote.quantity} · No extra shipping</small></div>
              <b aria-live="polite">{formatMajorCurrencyValue(fromMinorUnit(quote.totalMinor, quote.currency), quote.currency)}</b>
            </div>
            {paid ? (access?.fromOrder && <a className={styles.primary} href={'/orders/' + orderId + '/materials'}>Upload your recording →</a>) :
              <>
                <div className={styles.row}>
                  <label htmlFor="paymentCurrency">Payment currency</label>
                  <select id="paymentCurrency" value={quote.currency} disabled={busy || !!quote.attempt}
                    onChange={event => act('quote', event.target.value)}>
                    {SUPPORTED_CHECKOUT_CURRENCIES.map(code => <option key={code}>{code}</option>)}
                  </select>
                </div>
                <button className={styles.primary} disabled={busy} onClick={() => act('start')}>
                  {busy ? 'Please wait…' : quote.attempt ? 'Resume checkout →' : 'Continue to payment →'}
                </button>
                <small className="text-center">{quote.attempt ?
                  <button disabled={busy} onClick={() => dialog.current?.showModal()}>Cancel checkout to change currency</button>
                  : 'Secure checkout with Stripe'}</small>
              </>}
          </div>
          <p className={styles.note}>{paid ? 'To upload your recording for this book, use the secure link in your upgrade confirmation email.' :
            'After payment, you can upload your recording. We’ll email you a new PDF to review before printing.'}</p>
        </section>
      </div>}
      <dialog ref={dialog} aria-labelledby="cancelTitle">
        <h2 id="cancelTitle">Cancel this checkout?</h2>
        <p>The current payment link will stop working. You can choose another currency while the upgrade window is open. Your original order stays in place.</p>
        <button onClick={() => dialog.current?.close()}>Keep checkout</button>
        <button className={styles.primary} onClick={() => { dialog.current?.close(); act('cancel') }}>Cancel checkout</button>
      </dialog>
    </main>
  </div>
}
