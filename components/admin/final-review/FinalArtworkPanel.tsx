'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, RefreshCw } from 'lucide-react'
import { downloadZip } from 'client-zip'
import { useArtworkFilmstrip } from './useArtworkFilmstrip'
import type { FinalJobPageRow } from '@/lib/finalReview'
import type { ArtworkPage } from '@/lib/final-artwork-admin'
import { clickBlobDownload, requestApprovedSourceZipDestination } from '@/lib/admin-approved-source-export-client'

const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[var(--admin-card-line)] bg-white px-3 text-sm font-semibold disabled:opacity-45 focus-visible:outline-2'
const pageName = (order: number) => order === 0 ? 'Front cover' : 'Page ' + order
const sourceName = {cover: 'Purchased Preview cover', gift_cover: 'Face-edited cover', face: 'Face edit', original: 'Original artwork'}
const stateName = {ready: 'Ready', pending: 'Awaiting artwork', needs_review: 'Needs attention', rejected: 'Face edit rejected', unavailable: 'Image unavailable'}

class ArtworkUnavailable extends Error {}

async function loadPages(job: string, signal: AbortSignal): Promise<ArtworkPage[]> {
  const res = await fetch('/api/admin/final-jobs/' + job + '/artwork', {cache: 'no-store', signal})
  if ([401, 403, 404].includes(res.status)) throw new ArtworkUnavailable('Artwork is unavailable. Check your access and refresh.')
  if (!res.ok) throw new Error('Could not load artwork. Refresh to try again.')
  return (await res.json()).pages
}

export function FinalArtworkPanel({job, reviewPages, selected, onSelect}: {job: string; reviewPages: FinalJobPageRow[]; selected?: number; onSelect: (index: number) => void}) {
  const [pages, setPages] = useState<ArtworkPage[]>([])
  const [refreshing, setRefreshing] = useState(true)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'page' | 'zip' | null>(null)
  const [completed, setCompleted] = useState(0)
  const [receipt, setReceipt] = useState('')
  const [brokenUrl, setBrokenUrl] = useState('')
  const download = useRef<AbortController | null>(null)
  useEffect(() => () => download.current?.abort(), [job])
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    setReceipt('')
    setBrokenUrl('')
    loadPages(job, controller.signal).then(result => { if (!controller.signal.aborted) setPages(result) })
      .catch(e => {
        if (controller.signal.aborted) return
        if (e instanceof ArtworkUnavailable) setPages([])
        setError(e.message)
      })
      .finally(() => { if (!controller.signal.aborted) setRefreshing(false) })
    return () => controller.abort()
  }, [job, revision])

  const current = pages.find(p => p.page_index === selected) ?? pages[0]
  const { strip, thumbnail } = useArtworkFilmstrip(pages, current?.output_order)
  const count = pages.filter(p => p.url).length
  const gaps = pages.filter(p => p.state !== 'ready' && p.state !== 'pending')
  async function save(wholeBook: boolean) {
    if (!current || refreshing || download.current) return
    const controller = new AbortController()
    download.current = controller
    setBusy(wholeBook ? 'zip' : 'page')
    setCompleted(0)
    setReceipt('')
    setError('')
    const archiveName = job + '-face-swap-only.zip'
    try {
      const handle = wholeBook ? await requestApprovedSourceZipDestination(archiveName) : null
      const fresh = await loadPages(job, controller.signal)
      if (fresh.some((page, i) => page.state !== pages[i]?.state ||
          page.url?.split('?')[0] !== pages[i]?.url?.split('?')[0])) setPages(fresh)
      const chosen = wholeBook ? fresh : fresh.filter(p => p.page_index === current.page_index)
      if (chosen.length !== (wholeBook ? 31 : 1) || chosen.some(p => !p.url)) throw new Error('Artwork is not ready for this download.')
      async function* images() {
        for (const p of chosen) {
          const res = await fetch(p.url!, {credentials:'omit', cache:'no-store', signal:controller.signal})
          const ext = ({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'} as Record<string,string>)[res.headers.get('content-type')?.split(';')[0] ?? '']
          if (!res.ok || !ext) throw new Error('Could not download ' + pageName(p.output_order) + '. Refresh and try again.')
          const slot = reviewPages.find(item => item.page_index === p.page_index)
          let base = 'page00_R_A'
          if (p.source !== 'cover' && p.source !== 'gift_cover') {
            if (!slot?.spread_index || !slot.side) throw new Error('Missing page layout for ' + pageName(p.output_order))
            const spread = String(slot.spread_index).padStart(2, '0')
            base = 'page' + spread + '_' + (slot.side === 'left' ? 'L' : 'R') + '_' + (p.source === 'face' ? 'A' : 'B')
          }
          yield {name: base + '.' + ext, input:res}
          if (!controller.signal.aborted) setCompleted(n => n + 1)
        }
      }
      if (wholeBook) {
        const zip = downloadZip(images())
        if (handle && zip.body) await zip.body.pipeTo(await handle.createWritable(), {signal:controller.signal})
        else clickBlobDownload(await zip.blob(), archiveName)
      } else {
        for await (const image of images()) clickBlobDownload(await image.input.blob(), image.name)
      }
      if (!controller.signal.aborted) setReceipt(wholeBook
        ? (handle ? 'ZIP saved - 31 pages' : 'ZIP ready - sent to your browser')
        : 'Page ready - sent to your browser')
    } catch (e) {
      if (!controller.signal.aborted && e instanceof ArtworkUnavailable) setPages([])
      if (!controller.signal.aborted && !(e instanceof Error && e.name === 'AbortError')) setError(e instanceof Error ? e.message : 'Download failed.')
    } finally {
      download.current = null
      if (!controller.signal.aborted) setBusy(null)
    }
  }
  return <section aria-label="Book artwork" className="space-y-3 text-[var(--admin-ink)]">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="font-bold">Book artwork {pages.length > 0 && <small className="ml-2 font-medium text-[var(--admin-muted)]">{count} / 31 ready</small>}</h3>
        <p className="text-sm text-[var(--admin-muted)]">A pages are face-swapped. B pages use the original artwork.</p></div>
      <div className="flex flex-col gap-1 sm:items-end"><div className="flex flex-wrap gap-2">
        <button type="button" className={button} aria-label="Refresh artwork" disabled={!!busy || refreshing} onClick={() => { setRefreshing(true); setRevision(n => n+1) }}><RefreshCw size={15}/></button>
        <button type="button" className={button} disabled={!!busy || refreshing || !current?.url} onClick={() => void save(false)}><Download size={15}/>{busy === 'page' ? 'Downloading...' : 'Download page'}</button>
        <button type="button" className={button} disabled={!!busy || refreshing || count !== 31} onClick={() => void save(true)}>{busy === 'zip' ? 'Downloading... ' + completed + ' / 31' : 'Download ZIP'}</button>
      </div><span role="status" className="empty:hidden text-xs text-[var(--admin-muted)]">{receipt}</span></div>
    </header>
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    {!current && !error && <p role="status">Loading artwork...</p>}
    {gaps.length > 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{gaps.length} {gaps.length === 1 ? 'page needs' : 'pages need'} attention. <button className="underline" onClick={() => onSelect(gaps[0].page_index)}>View {pageName(gaps[0].output_order).toLowerCase()}</button></p>}
    {current && <div className="overflow-hidden rounded-xl border border-[var(--admin-card-line)]">
      <div className="flex items-center justify-between gap-2 bg-[var(--admin-panel-2)] p-3">
        <div><h4 className="font-bold">{pageName(current.output_order)}</h4><p className="text-xs text-[var(--admin-muted)]">{sourceName[current.source]} &middot; {stateName[current.state]}</p></div>
        <div className="flex gap-1">{([-1,1] as const).map(step => <button key={step} type="button" className={button} aria-label={step < 0 ? 'Previous page' : 'Next page'}
          disabled={!pages[current.output_order + step]} onClick={() => onSelect(pages[current.output_order + step].page_index)}>{step < 0 ? <ChevronLeft size={16}/> : <ChevronRight size={16}/>}</button>)}</div>
      </div>
      <div className="grid min-h-48 place-items-center bg-[var(--admin-panel-2)] p-3">
        {current.url && current.url !== brokenUrl ? <img src={current.url} alt={pageName(current.output_order)} onError={() => setBrokenUrl(current.url!)} className="max-h-[48vh] max-w-full rounded-lg object-contain" />
          : <p className="text-sm text-[var(--admin-muted)]">{current.url ? 'Could not open the image. Refresh artwork to try again.' : stateName[current.state]}</p>}
      </div>
      <nav ref={strip} aria-label="Select artwork page" className="flex gap-2 overflow-x-auto p-3">
        {pages.map(p => <button key={p.page_index} type="button" aria-label={pageName(p.output_order) + ', ' + stateName[p.state]} aria-pressed={p === current}
          data-order={p.output_order}
          onClick={() => onSelect(p.page_index)} className="w-16 shrink-0 rounded-lg border border-[var(--admin-card-line)] p-1 text-xs aria-pressed:border-amber-600">
          {thumbnail(p) ? <img alt="" src={thumbnail(p)} className="aspect-square w-full rounded object-contain"/>
            : <span className="grid aspect-square place-items-center bg-[var(--admin-panel-2)]">{p.state === 'ready' ? <span aria-hidden="true" className="h-5 w-4 rounded-sm border border-current opacity-40"/> : p.state === 'pending' ? '...' : '!'}</span>}
          {p.output_order || 'Cover'}</button>)}
      </nav>
    </div>}
  </section>
}
