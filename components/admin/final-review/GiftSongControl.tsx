'use client'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'

type Song = {
  brief: { song_style: string; song_ideas: string; song_language: string }
  revision: number
  editable: boolean
  current: string | null
  published: string | null
  audio: string | null
}

export function GiftSongControl({ job }: { job: string }) {
  const url = `/api/admin/final-jobs/${job}/song`
  const [song, setSong] = useState<Song | null>(null)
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
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the song')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <h3 className="font-semibold">Christmas song</h3>
      {song && (
        <>
          <p className="text-sm">
            {song.brief.song_style} ?{' '}
            {song.brief.song_language === 'en' ? 'English' : song.brief.song_language}
          </p>
          {song.brief.song_ideas && <p className="whitespace-pre-wrap text-sm">{song.brief.song_ideas}</p>}
          <p className="text-sm">
            {song.current
              ? 'Selected for this proof'
              : song.published
                ? 'Previously released song'
                : 'Choose the finished song to release with this PDF.'}
          </p>
          {song.audio && <audio controls preload="none" src={song.audio} className="w-full" />}
          {song.editable && (
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-sm font-medium">
                Upload MP3{' '}
                <input
                  type="file"
                  accept=".mp3,audio/mpeg"
                  disabled={busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void select(file)
                  }}
                />
              </label>
              {song.published && !song.current && (
                <button type="button" disabled={busy} onClick={() => select()}>
                  Use previously released song
                </button>
              )}
            </div>
          )}
        </>
      )}
      {busy && <p role="status">Saving song…</p>}
      {error && (
        <p role="alert">
          {error}{' '}
          <button
            type="button"
            onClick={() =>
              load()
                .then(() => setError(''))
                .catch((e) => setError(e.message))
            }
          >
            Reload song
          </button>
        </p>
      )}
    </section>
  )
}
