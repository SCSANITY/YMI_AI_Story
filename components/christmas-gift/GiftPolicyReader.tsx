'use client'

import { useEffect, useRef, useState, type RefObject } from 'react'
import { fetchPublishedLegalContentSnapshot } from '@/lib/published-legal-content-client'
import type { PublishedLegalContentSnapshot } from '@/lib/published-legal-content-core'
import { ReadingSections } from '@/components/legal/ReadingSections'

const topics = { '/privacy':'privacy', '/shipping-policy':'shipping', '/refund-policy':'refund', '/impact':'impact' } as const
type Topic = typeof topics[keyof typeof topics]
const labels = {
  es: ['Cerrar','Abrir página completa','Este pedido','Leer la política completa','Cargando…','No se ha podido cargar el contenido.','Texto en inglés','En vigor desde','Versión'],
  fr: ['Fermer','Ouvrir la page complète','Cette commande','Lire le texte intégral','Chargement…','Impossible de charger le contenu.','Texte en anglais','En vigueur depuis le','Version'],
  de: ['Schließen','Ganze Seite öffnen','Diese Bestellung','Vollständige Richtlinie lesen','Wird geladen…','Der Inhalt konnte nicht geladen werden.','Englischer Originaltext','Gültig ab','Version'],
  en: ['Close', 'Open full page', 'This order', 'Read the full policy', 'Loading…', 'Content could not be loaded.', 'English', 'Effective', 'Version'],
  'zh-Hant': ['關閉','開啟完整頁面','這筆訂單','閱讀完整政策','載入中…','暫時無法載入內容。','英文正文','生效日期','版本'],
  'zh-Hans': ['关闭','打开完整页面','这笔订单','阅读完整政策','加载中…','暂时无法加载内容。','英文正文','生效日期','版本'],
}
type Entry = { topic:Topic, link:HTMLAnchorElement, locale:keyof typeof labels }
export function GiftPolicyReader({ tray }: { tray:RefObject<HTMLDivElement | null> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [entry, setEntry] = useState<Entry | null>(null)
  const [snapshot, setSnapshot] = useState<PublishedLegalContentSnapshot | null>(null)
  const [failed, setFailed] = useState(false)
  const [freight, setFreight] = useState('')
  useEffect(() => {
    const root = tray.current
    function activate(event:MouseEvent) {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
      if (!link) return
      const topic = topics[link.pathname as keyof typeof topics]
      if (!topic) return
      event.preventDefault()
      const lang = document.documentElement.lang
      setSnapshot(null)
      setFailed(false)
      setEntry({topic,link,locale:Object.hasOwn(labels,lang) ? lang as keyof typeof labels : 'en'})
    }
    root?.addEventListener('click',activate)
    return () => root?.removeEventListener('click',activate)
  },[tray])
  useEffect(() => {
    if (!entry) return
    const controller = new AbortController()
    dialog.current?.showModal()
    const price = entry.topic === 'shipping' ? tray.current?.querySelector('#shipPrice') : null
    const readFreight = () => setFreight(price?.textContent || '')
    readFreight()
    const observer = new MutationObserver(readFreight)
    if (price) observer.observe(price,{childList:true,characterData:true,subtree:true})
    fetchPublishedLegalContentSnapshot(controller.signal).then(result => {
      if (!controller.signal.aborted) setSnapshot(result)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => {controller.abort(); observer.disconnect()}
  },[entry,tray])
  async function dismiss() {
    const panel = dialog.current
    if (!panel?.open || panel.dataset.closing) return
    panel.dataset.closing = 'true'
    // Keep the dialog modal until the return journey finishes, including rapid reversals.
    await Promise.allSettled(panel.getAnimations().map(animation => animation.finished))
    if (panel.open) panel.close()
  }
  if (!entry) return null
  const copy = labels[entry.locale]
  const doc = entry.topic === 'impact' ? null : snapshot?.documents[entry.topic]
  const sections = doc?.sections ?? snapshot?.footerContent.impact ?? []
  const photo = entry.topic === 'privacy' ? sections.find(s => /photo/i.test(s.title ?? '')) : null
  return <dialog className="gift-reader" ref={dialog} aria-labelledby="gift-reader-title"
    onCancel={event => {event.preventDefault();void dismiss()}}
    onClose={() => {setEntry(null);entry.link.focus({preventScroll:true})}}
    onClick={e => {if(e.target === dialog.current) {
      const box = e.currentTarget.getBoundingClientRect()
      if(e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) void dismiss()
    }}}>
    <header><h2 id="gift-reader-title">{entry.link.textContent}</h2>
      <button type="button" className="gift-dismiss" aria-label={copy[0]} onClick={dismiss} autoFocus /></header>
    <div className="gift-reader-body">
      {entry.topic === 'shipping' && freight && <aside><strong>{copy[2]}</strong><span>{freight}</span></aside>}
      {!snapshot && <p role="status">{failed ? copy[5] : copy[4]}</p>}
      {snapshot && <>
        <small>{copy[6]}{doc && <> · {copy[7]} {doc.effectiveDate} · {copy[8]} {doc.version}</>}</small>
        {photo ? <><article lang="en"><ReadingSections sections={[photo]} /></article>
          <details><summary>{copy[3]}</summary><article lang="en"><ReadingSections sections={sections} /></article></details>
        </> : <article lang="en"><ReadingSections sections={sections} /></article>}
      </>}
      <a className="gift-reader-source" href={entry.link.href} target="_blank" rel="noopener noreferrer">{copy[1]} ↗</a>
    </div>
  </dialog>
}
