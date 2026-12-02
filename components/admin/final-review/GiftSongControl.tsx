'use client'
import { useCallback, useEffect, useState } from 'react'
import { AudioLines, Music, Upload } from 'lucide-react'
import { giftSongAttention } from '@/lib/gift-song'
import { CopyButton } from './ProductionMaterials'
import styles from './GiftSongControl.module.css'
import { supabase } from '@/lib/supabase'

type Song = {
  brief: { song_style: string; song_ideas: string }
  revision: number
  editable: boolean
  current: string | null
  published: string | null
  audio: string | null
}

export function GiftSongControl({ job, onSaved }: { job: string; onSaved: () => void }) {
  const url = `/api/admin/final-jobs/${job}/song`
  const [song, setSong] = useState<Song | null>(null)
  const [copyNotice, setCopyNotice] = useState('')
  useEffect(() => {
    if (!copyNotice) return
    const timer = window.setTimeout(() => setCopyNotice(''), 2500)
    return () => window.clearTimeout(timer)
  }, [copyNotice])
  async function copyIdeas() {
    if (!song?.brief.song_ideas) return
    try {
      await navigator.clipboard.writeText(song.brief.song_ideas)
      setCopyNotice('Copied')
    } catch {
      setCopyNotice('Select and copy the text manually.')
    }
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    const response = await fetch(url, { cache: 'no-store' })
    if (!response.ok) throw new Error('Could not load the song. Please retry.')
    setSong(await response.json())
  }, [url])
  useEffect(() => {
    load().catch((e) => setError(e.message))
  }, [load])
  async function select(file?: File) {
    if (!song) return
    setBusy(true)
    setError('')
    async function request(action: string, path?: string) {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, path, revision: song?.revision, previous: song?.current }),
      })
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || 'Could not save the song')
      return data
    }
    try {
      if (file) {
        const spec = await request('upload')
        const upload = await supabase.storage
          .from('raw-private')
          .uploadToSignedUrl(spec.path, spec.token, file, { contentType: 'audio/mpeg', upsert: false })
        if (upload.error) throw new Error(upload.error.message)
        await request('select', spec.path)
      } else await request('keep')
      onSaved()
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the song')
    } finally {
      setBusy(false)
    }
  }
  const attention = song && giftSongAttention(song)
  const status = song && (attention || (song.editable ? 'Selected for this proof' : 'Released'))
  return (
    <section className={styles.card} aria-label="Christmas song">
      <header className={styles.header}>
        <h3><span className={styles.music}><Music size={18} aria-hidden="true" /></span>Christmas song</h3>
        {status && <span className={styles.status} data-attention={Boolean(attention)}>{status}</span>}
      </header>
      {song ? <>
        <dl className={styles.brief}>
          <div><dt>Requested style</dt><dd>{song.brief.song_style}</dd></div>
          <div><dt>Customer’s ideas
            {song.brief.song_ideas && <CopyButton label="customer’s ideas" onClick={() => void copyIdeas()} />}
            <span role="status">{copyNotice}</span>
          </dt><dd>{song.brief.song_ideas || 'None provided'}</dd></div>
        </dl>
        <div className={styles.footer}>
          <div><strong><AudioLines size={16} aria-hidden="true" />Finished audio</strong>
            <p>{song.editable ? 'For delivery with the customer PDF.' : 'Included with the released PDF.'}</p>
          </div>
          {song.editable && <div className={styles.actions}>
            {song.published && !song.current && <button type="button" disabled={busy} onClick={() => void select()}>Use previous song</button>}
            <label className={styles.upload}><Upload size={16} aria-hidden="true" />{song.current ? 'Replace MP3' : 'Upload MP3'}
              <input type="file" accept=".mp3,audio/mpeg" disabled={busy} onChange={e => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void select(file)
              }} />
            </label>
          </div>}
          {song.audio && <audio aria-label="Finished Christmas song" controls preload="none" src={song.audio} />}
          {busy && <p className={styles.message} role="status">Saving song…</p>}
        </div>
      </> : !error && <p className={styles.notice} role="status">Loading song…</p>}
      {error && <div className={styles.notice} role="alert">{error}
        <button type="button" onClick={() => load().then(() => setError('')).catch(e => setError(e.message))}>Reload song</button>
      </div>}
    </section>
  )
}
