'use client'

import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronUp } from 'lucide-react'
import css from './CheckoutBookList.module.css'

function rows(list: HTMLElement) {
  return Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-book-row]'))
}

type Range = { first: number; last: number; count: number; up: boolean; down: boolean }

export function CheckoutBookList({ tools, children }: { tools?: HTMLElement | null; children: ReactNode }) {
  const list = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState<Range | null>(null)

  useLayoutEffect(() => {
    const el = list.current!
    const desktop = matchMedia('(min-width: 800px) and (pointer: fine)')
    let books: HTMLElement[] = []
    function sync() {
      if (!el.style.maxHeight) return
      const top = el.scrollTop
      const bottom = top + el.clientHeight
      const visible = books.filter(row => {
        const center = row.offsetTop + row.offsetHeight / 2
        return center >= top && center <= bottom
      })
      el.parentElement!.style.setProperty('--offset', (100 * top / el.scrollHeight) + '%')
      el.parentElement!.style.setProperty('--size', (100 * el.clientHeight / el.scrollHeight) + '%')
      if (!visible.length) return
      const next = { first: books.indexOf(visible[0]) + 1, last: books.indexOf(visible[visible.length - 1]) + 1,
        count: books.length, up: top > 1, down: bottom < el.scrollHeight - 1 }
      setRange(prev => prev && prev.first === next.first && prev.last === next.last &&
        prev.count === next.count && prev.up === next.up && prev.down === next.down ? prev : next)
    }

    function size() {
      if (!desktop.matches || books.length <= 4) {
        el.style.maxHeight = ''
        el.scrollTop = 0
        setRange(null)
        return
      }
      // Leave space for the checkout header and totals. Measure real rows, including wrapped titles.
      const extent = (n: number) => books[n - 1].offsetTop + books[n - 1].offsetHeight
      let count = 4
      while (count > 2 && extent(count) > window.innerHeight - 420) count--
      el.style.maxHeight = extent(count) + 'px'
      sync()
    }

    const resize = new ResizeObserver(size)
    function scan() {
      resize.disconnect()
      books = rows(el)
      resize.observe(el)
      books.forEach(row => resize.observe(row))
      size()
    }
    // AnimatePresence may keep an exiting row mounted beyond the render that removed it.
    const changes = new MutationObserver(scan)
    changes.observe(el, { childList: true })
    scan()
    desktop.addEventListener('change', size)
    window.addEventListener('resize', size)
    el.addEventListener('scroll', sync, { passive: true })
    return () => {
      changes.disconnect()
      resize.disconnect()
      desktop.removeEventListener('change', size)
      window.removeEventListener('resize', size)
      el.removeEventListener('scroll', sync)
    }
  }, [])

  function advance(forward: boolean) {
    const el = list.current!
    const books = rows(el)
    const target = forward ? books.find(row => row.offsetTop > el.scrollTop + 4)
      : books.reverse().find(row => row.offsetTop < el.scrollTop - 4)
    el.scrollTo({ top: target?.offsetTop ?? (forward ? el.scrollHeight : 0),
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }

  function drag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    const el = list.current!
    const rail = event.currentTarget
    const track = rail.getBoundingClientRect()
    const thumb = rail.firstElementChild!.getBoundingClientRect()
    const grab = event.target === rail ? thumb.height / 2 : event.clientY - thumb.top
    const move = (y: number) => { el.scrollTop = (y - track.top - grab) * el.scrollHeight / track.height }
    rail.setPointerCapture(event.pointerId)
    rail.onpointermove = e => move(e.clientY)
    rail.onlostpointercapture = () => { rail.onpointermove = null }
    move(event.clientY)
  }

  return <>
    {range && tools && createPortal(<div className={css.nav}>
      <span>{range.first}–{range.last} of {range.count}</span>
      <button type="button" aria-label="Previous book" aria-controls="checkout-book-list"
        disabled={!range.up} onClick={() => advance(false)}><ChevronUp size={17} /></button>
      <button type="button" aria-label="Next book" aria-controls="checkout-book-list"
        disabled={!range.down} onClick={() => advance(true)}><ChevronDown size={17} /></button>
    </div>, tools)}
    <div className={css.wrap}>
      <div id="checkout-book-list" ref={list} className={css.list + ' space-y-3'} data-scroll={!!range}
        role={range ? 'region' : undefined} aria-label={range ? 'Books in this checkout' : undefined}
        tabIndex={range ? 0 : undefined}>{children}</div>
      {range && <div className={css.rail} aria-hidden="true" onPointerDown={drag}><span /></div>}
    </div>
  </>
}
