import type { requestBookRemoval } from './book-removal'

type RemovalResult = Awaited<ReturnType<typeof requestBookRemoval>>

// One visit, one order. Gather adjacent clicks and keep just one request in flight.
// A failure ends this run. Only the confirmed prefix may be committed locally.
export function createCheckoutReturns(
  order: string | Promise<string | null>,
  send: (ids: string[], orderId: string) => Promise<RemovalResult>,
  project: (ids: string[]) => void,
  commit: (batch: string[], saved: string[]) => void,
  finish: (result: RemovalResult) => void,
) {
  const pending = new Map<string, (saved: boolean) => void>()
  const saved: string[] = []
  let stopped = false
  let sending = false
  let timer: number | undefined

  function settle(result?: RemovalResult) {
    if (stopped) return
    stopped = true
    window.clearTimeout(timer)
    if (result) finish(result)
    pending.forEach((resolve, id) => resolve(saved.includes(id)))
    pending.clear()
  }

  async function flush() {
    if (stopped || sending || !pending.size) return
    window.clearTimeout(timer)
    sending = true
    // The original selection must finish binding first. Take the batch only
    // afterwards, so clicks made during that wait require one return request.
    const orderId = typeof order === 'string' ? order : await order
    if (!orderId) {
      settle({ status: 'failed', error: undefined })
      return
    }
    while (!stopped) {
      const batch = Array.from(pending.keys()).slice(saved.length)
      let result: RemovalResult
      try {
        result = await send(batch, orderId)
      } catch {
        result = { status: 'failed', error: undefined }
      }
      if (stopped) return
      if (result.status === 'saved') {
        saved.push(...batch)
        // Persist each receipt before the next request. Navigation may interrupt it.
        commit(batch, saved)
        batch.forEach(id => pending.get(id)?.(true))
      }
      if (result.status !== 'saved' || saved.length === pending.size) {
        settle(result)
        return
      }
    }
  }

  return {
    add(id: string) {
      if (stopped || pending.has(id)) return Promise.resolve(false)
      return new Promise<boolean>(resolve => {
        pending.set(id, resolve)
        project(Array.from(pending.keys()))
        if (pending.size === 1) timer = window.setTimeout(flush, 120)
      })
    },
    has: (id: string) => pending.has(id),
    flush,
    stop: () => settle(),
  }
}
