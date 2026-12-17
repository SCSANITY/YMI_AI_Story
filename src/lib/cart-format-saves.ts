import type { CartItem, BookPackagePrice } from '@/types'
import { normalizePurchasePackageType, type PurchasePackageType as Format } from '@/lib/purchase-configuration'
import { LatestFormat } from '@/lib/latest-format'
import { PurchaseConfigurationRequestError, savePurchaseConfiguration } from '@/services/purchaseConfiguration'

export type FormatIssue = { message: string; retry?: Format; reload?: boolean }
type Effects = {
  customerId?: string
  confirm: (target: Format) => Promise<boolean>
  read: (signal: AbortSignal) => Promise<CartItem[]>
  commit: (item: CartItem) => void
  changed: () => void
}
// A Checkout click may arrive while /orders/start is binding the original rows.
type CheckoutBinding = {
  order: string | Promise<string | null>
  current: () => boolean
}
type Change = {
  base: CartItem
  target: Format
  quote: BookPackagePrice
  initialFormat: Format
  delay: LatestFormat
  ready: boolean
  binding?: CheckoutBinding
  saving: boolean
  done: Promise<boolean>
  resolve: (ok: boolean) => void
}
const group = (item: CartItem) => item.orderId || item.id
const typeOf = (item: CartItem) => normalizePurchasePackageType(item.personalization?.bookType)

export function applyCartFormat(item: CartItem, target: Format, price: number): CartItem {
  if (!item.personalization) return item
  const detail = item.personalization
  return { ...item, priceAtPurchase: price, personalization: {
    ...detail, bookType: target, textOverrides: { ...detail.textOverrides, book_type: target },
  } }
}

// One instance per shopper in GlobalProvider. No optimistic values enter
// confirmed cart state, checkout snapshots or storage before acknowledgement.
export class CartFormatSaves {
  private pending = new Map<string, Change>()
  private issues = new Map<string, FormatIssue>()
  private active = new Set<string>()
  private confirming?: Promise<boolean>
  private closed = false
  private abort = new AbortController()
  private revision = 0
  constructor(private effects: Effects) {}

  get epoch() { return this.revision }
  // A cart read started before removal must not restore a deleted line or its old order binding.
  invalidateReads() { this.revision++ }
  get saving() { return this.pending.size > 0 }
  // Dedication reads change only once, after the final physical/PDF choice.
  initialFormat(item: CartItem) { return this.pending.get(item.id)?.initialFormat ?? typeOf(item) }
  busy(id: string) { return this.pending.has(id) }
  issue(id: string) { return this.issues.get(id) }
  blocked(id: string) { return this.busy(id) || this.issues.has(id) }
  dismiss(id: string) {
    if (this.issues.delete(id)) this.effects.changed()
  }
  open() {
    this.closed = false
    if (this.abort.signal.aborted) this.abort = new AbortController()
  }
  dispose() {
    this.closed = true
    this.revision++
    this.abort.abort()
    for (const task of this.pending.values()) {
      task.delay.cancel()
      task.resolve(false)
    }
    this.pending.clear()
    this.active.clear()
    this.issues.clear()
  }

  display(item: CartItem) {
    const task = this.pending.get(item.id)
    if (!task || task.base.creationId !== item.creationId) return item
    return applyCartFormat(item, task.target, task.quote.effectivePriceUsd)
  }

  choose(item: CartItem, target: Format, checkout?: CheckoutBinding) {
    if (this.closed || this.confirming || this.issue(item.id)?.reload) return
    let task = this.pending.get(item.id)
    const base = task?.base ?? item
    const price = item.book.packagePricing?.[target]
    if (!typeOf(base) || !base.creationId || !base.personalization?.previewJobId ||
        !price || !(price.effectivePriceUsd > 0) || !Number.isSafeInteger(price.version) ||
        (task ? task.target : typeOf(item)) === target) return
    this.issues.delete(item.id)
    if (!task) {
      let resolve!: (ok: boolean) => void
      const done = new Promise<boolean>(ok => { resolve = ok })
      task = {base, target, initialFormat: typeOf(base)!, quote: price, delay: new LatestFormat(), ready:false, saving:false, done, resolve}
      this.pending.set(item.id, task)
      if (checkout) {
        task.binding = checkout
        void this.bindOrder(task, checkout)
      }
    }
    task.target = target
    task.quote = price
    task.ready = false
    task.delay.cancel()
    if (!task.saving && target === typeOf(task.base)) {
      this.finish(task, true)
      return task.done
    }
    task.delay.schedule(() => {
      task.ready = true
      this.pump()
    })
    this.effects.changed()
    return task.done
  }

  private async bindOrder(task: Change, checkout: CheckoutBinding) {
    const id = await Promise.resolve(checkout.order).catch(() => null)
    if (this.pending.get(task.base.id) !== task) return
    if (!id || !checkout.current() || (task.base.orderId && task.base.orderId !== id)) {
      this.finish(task, false, {message:'Could not confirm the order for this book. Review your cart before continuing.', reload:true})
      return
    }
    task.base = { ...task.base, orderId:id }
    task.binding = undefined
    this.pump()
  }

  async flush(items: CartItem[]) {
    if (this.closed) return false
    const groups = new Set(items.map(group))
    const tasks = [...this.pending.values()].filter(t => groups.has(group(t.base)) || items.some(item => item.id === t.base.id))
    if (items.some(x => this.issues.has(x.id))) return false
    for (const task of tasks) task.delay.flush()
    const results = await Promise.all(tasks.map(t => t.done))
    return !this.closed && results.every(Boolean) && items.every(x => !this.blocked(x.id))
  }

  private finish(task: Change, ok: boolean, issue?: FormatIssue) {
    if (this.pending.get(task.base.id) !== task) return
    task.delay.cancel()
    this.pending.delete(task.base.id)
    if (issue) this.issues.set(task.base.id, issue)
    task.resolve(ok)
    this.effects.changed()
  }

  private pump() {
    if (this.closed) return
    for (const task of this.pending.values()) {
      const key = group(task.base)
      if (task.binding || !task.ready || task.saving || this.active.has(key)) continue
      this.active.add(key)
      task.ready = false
      task.saving = true
      void this.write(task).finally(() => {
        task.saving = false
        this.active.delete(key)
        this.pump()
      })
    }
  }

  // Give each network operation a deadline, excluding time the shopper spends
  // in a payment-link dialog. Aborting a fetch does not prove a write failed.
  private async request<T>(run: (signal: AbortSignal, pause: (waiting: boolean) => void) => Promise<T>) {
    const controller = new AbortController()
    const parent = this.abort.signal
    const stop = () => controller.abort()
    parent.addEventListener('abort', stop, {once:true})
    let timer = setTimeout(stop, 20000)
    try {
      return await run(controller.signal, waiting => {
        clearTimeout(timer)
        if (!waiting) timer = setTimeout(stop, 20000)
      })
    } finally {
      clearTimeout(timer)
      parent.removeEventListener('abort', stop)
    }
  }

  private async write(task: Change) {
    const {base, target} = task
    const expected = typeOf(base)!
    const price = task.quote
    const current = () => !this.closed && this.pending.get(base.id) === task
    const commit = (row: CartItem) => {
      task.base = row
      this.revision++
      this.effects.commit(row)
      if (task.target === typeOf(row)) this.finish(task, true)
    }
    let staleQuestion = false
    try {
      const result = await this.request((signal, pause) => savePurchaseConfiguration({
        creationId: base.creationId!, expectedPreviewJobId: base.personalization!.previewJobId!,
        customerId: this.effects.customerId, signal, packageType: target,
        change: { expected, cartItemId: base.id, version: price.version },
        confirmChange: async () => {
          pause(true)
          // Two different orders can reach the consent step together.
          while (this.confirming && current()) await this.confirming
          if (!current() || task.target !== target) { staleQuestion = true; return false }
          this.confirming = this.effects.confirm(target)
          try { return await this.confirming && current() && task.target === target }
          finally {
            this.confirming = undefined
            pause(false)
          }
        },
      }))
      if (!current()) return
      if (result.cartItemId !== base.id || result.packageType !== target ||
          result.packagePriceVersion !== price.version || result.priceAtPurchase !== price.effectivePriceUsd) {
        throw new Error('Unexpected format receipt')
      }
      commit(applyCartFormat(base, target, result.priceAtPurchase))
    } catch (error) {
      if (!current()) return
      if (staleQuestion) {
        if (task.target === expected) this.finish(task, true)
        return
      }
      const denied = error instanceof PurchaseConfigurationRequestError ? error : null
      if (denied?.code === 'cart_format_cancelled') {
        // One payment link covers every line on this order.
        for (const other of this.pending.values()) {
          if (group(other.base) === group(base)) this.finish(other, false)
        }
        return
      }
      // The response can be lost after a successful write. Reconcile only
      // this line. Never let an older full-cart response clobber another save.
      const rows = await this.request(signal => this.effects.read(signal)).catch(() => null)
      if (!current()) return
      const row = rows?.find(x => x.id === base.id && x.creationId === base.creationId &&
        x.personalization?.previewJobId === base.personalization?.previewJobId)
      if (!row || !typeOf(row)) {
        this.finish(task, false, {message: 'Couldn’t verify this book. Reload your cart before continuing.', reload:true})
        return
      }
      // A lost acknowledgement can be followed by a newer pick. Never
      // silently adopt a new quote for that pick from the recovery GET.
      const desired = row.book.packagePricing?.[task.target]
      if (desired?.version !== task.quote.version ||
          desired.effectivePriceUsd !== task.quote.effectivePriceUsd ||
          group(row) !== group(base) || row.quantity !== base.quantity) {
        this.revision++
        this.effects.commit(row)
        this.finish(task, false, {message:'This book changed. Review its current format and price.'})
        return
      }
      const latest = row.book.packagePricing?.[target]
      const sameQuote = latest?.version === price.version && latest.effectivePriceUsd === price.effectivePriceUsd
      const refused = denied && denied.status < 500
      if (!refused && sameQuote && typeOf(row) === target && row.priceAtPurchase === price.effectivePriceUsd) {
        commit(row)
        return
      }
      this.revision++
      this.effects.commit(row)
      if ((error as { name?: string } | null)?.name === 'AbortError') {
        this.finish(task, false, {message:'Saving timed out. Reload your cart to check the latest format.', reload:true})
        return
      }
      if (!refused && sameQuote && typeOf(row) === expected) {
        task.base = row
        if (task.target !== target) {
          if (task.target === expected) this.finish(task, true)
          return
        }
        this.finish(task, false, {message:'Couldn’t save. Your previous format and price are shown.', retry:target})
        return
      }
      this.finish(task, false, {message: denied?.message || 'This book changed. Review its current format and price.'})
    }
  }
}
