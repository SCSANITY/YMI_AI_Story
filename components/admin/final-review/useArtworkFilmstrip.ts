import { useEffect, useRef, useState } from 'react'
import type { ArtworkPage } from '@/lib/final-artwork-admin'
import { buildThumbBlob } from './thumbnail'

// The signed token rotates on refresh; a different artwork object has a different path.
function imageKey(page: ArtworkPage) {
  return page.page_index + ':' + page.url?.split('?')[0]
}

export function useArtworkFilmstrip(pages: ArtworkPage[], selectedOrder?: number) {
  const strip = useRef<HTMLElement>(null)
  const previews = useRef(new Map<string, string>())
  const [, redraw] = useState(0)
  useEffect(() => {
    const cache = previews.current
    return () => {
      for (const url of cache.values()) URL.revokeObjectURL(url)
      cache.clear()
    }
  }, [])
  useEffect(() => {
    const root = strip.current
    const controller = new AbortController()
    const cache = previews.current
    const keys = new Set(pages.filter(page => page.url).map(imageKey))
    for (const [key, url] of cache) {
      if (!keys.has(key)) {
        URL.revokeObjectURL(url)
        cache.delete(key)
      }
    }
    if (!root) return
    const visible = new Set<number>()
    const attempted = new Set<number>()
    let working = false
    async function drain() {
      if (working) return
      working = true
      try {
        for (const order of visible) {
          const page = pages[order]
          if (controller.signal.aborted) break
          if (!page?.url || attempted.has(order) || cache.has(imageKey(page))) continue
          attempted.add(order)
          try {
            const blob = await buildThumbBlob(page.url, 144, controller.signal)
            if (controller.signal.aborted) break
            cache.set(imageKey(page), URL.createObjectURL(blob))
            redraw(n => n + 1)
          } catch {
            // A manual refresh retries a failed thumbnail. The full image remains selectable.
          }
        }
      } finally {
        working = false
      }
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const order = Number((entry.target as HTMLElement).dataset.order)
        if (entry.isIntersecting) visible.add(order)
        else visible.delete(order)
      }
      void drain()
    }, {root})
    for (const tile of root.children) observer.observe(tile)
    return () => { observer.disconnect(); controller.abort() }
  }, [pages])
  useEffect(() => {
    const root = strip.current
    const tile = root?.querySelector<HTMLElement>(`[data-order="${selectedOrder}"]`)
    if (root && tile) root.scrollLeft += tile.getBoundingClientRect().left - root.getBoundingClientRect().left - (root.clientWidth - tile.clientWidth) / 2
  }, [selectedOrder])
  return {strip, thumbnail: (page: ArtworkPage) => page.url ? previews.current.get(imageKey(page)) : undefined}
}
