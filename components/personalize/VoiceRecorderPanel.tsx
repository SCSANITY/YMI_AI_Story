'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Mic, Square, Play, Pause, RotateCcw, AlertCircle, ShieldCheck, Sparkles } from 'lucide-react'
import { Button } from '@/components/Button'
import { useI18n } from '@/lib/useI18n'
import styles from './VoiceMethods.module.css'

type RecorderPhase = 'idle' | 'recording' | 'selected' | 'error'

export type PendingVoiceRecording = {
  file: File
  durationSeconds: number
}

type VoiceRecorderPanelProps = {
  disabled?:boolean
  compact?: boolean
  onCaptureChange?: (active:boolean)=>void
  onRecordLater?: () => void
  existingAssetId?: string | null
  existingSignedUrl?: string | null
  existingDurationSeconds?: number | null
  pendingRecording?: PendingVoiceRecording | null
  validationError?: string | null
  onRecordingSelected: (recording: PendingVoiceRecording | null) => void
  onClearValidation?: () => void
}

const PROMPT_TEXT =
  'Tonight, we begin a magical story made just for you. Every page is filled with love, wonder, courage, and gentle dreams, and my voice will always be here to guide you through each adventure.'

function getPreferredMimeType() {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') return ''
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || ''
}

function getFileExtension(mimeType: string) {
  if (mimeType.includes('mp4')) return 'm4a'
  if (mimeType.includes('webm')) return 'webm'
  if (mimeType.includes('ogg')) return 'ogg'
  return 'bin'
}

function formatTimer(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function VoiceRecorderPanel({
  disabled=false, compact=false, onCaptureChange, onRecordLater,
  existingAssetId,
  existingSignedUrl,
  existingDurationSeconds,
  pendingRecording,
  validationError,
  onRecordingSelected,
  onClearValidation,
}: VoiceRecorderPanelProps) {
  const { t } = useI18n()
  const [phase, setPhase] = useState<RecorderPhase>(existingAssetId ? 'selected' : 'idle')
  const [seconds, setSeconds] = useState(() => Math.max(0, Number(existingDurationSeconds) || 0))
  const [localError, setLocalError] = useState<string | null>(null)
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null)
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)

  const active=useRef(false)
  const starting=useRef(false)
  const [opening,setOpening]=useState(false)
  useEffect(()=>{active.current=true;return()=>{active.current=false}},[])
  const recordedBlobRef = useRef<Blob | null>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const timerRef = useRef<number | null>(null)
  const startAtRef = useRef<number>(0)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  const playbackUrl = recordedUrl || existingSignedUrl || null
  const combinedError = validationError || localError
  const effectivePhase: RecorderPhase =
    recordedBlob
      ? phase
      : existingAssetId && phase === 'idle'
        ? 'selected'
        : !existingAssetId && phase === 'selected'
          ? 'idle'
          : phase
  const showPlayback = Boolean(playbackUrl)
  const showReset = Boolean(recordedBlob || existingAssetId || seconds > 0)

  const statusText = useMemo(() => {
    switch (effectivePhase) {
      case 'recording':
        return t('voiceRecorder.statusRecording', {
          current: formatTimer(seconds),
        })
      case 'selected':
        return t('voiceRecorder.statusReady')
      case 'error':
        return combinedError || t('voiceRecorder.statusFailed')
      default:
        return t('voiceRecorder.statusIdle')
    }
  }, [combinedError, effectivePhase, seconds, t])

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
  }, [])

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const resetLocalRecording = useCallback(() => {
    if (recordedUrl) {
      URL.revokeObjectURL(recordedUrl)
    }
    setRecordedBlob(null)
    recordedBlobRef.current = null
    setRecordedUrl(null)
    setSeconds(0)
    setLocalError(null)
    setIsPlaying(false)
    onRecordingSelected(null)
  }, [onRecordingSelected, recordedUrl])

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
    }
    clearTimer()
    stopTracks()
  }, [clearTimer, stopTracks])

  const handleStartRecording = useCallback(async () => {
    onClearValidation?.()
    setLocalError(null)
    setIsPlaying(false)
    audioRef.current?.pause()
    resetLocalRecording()

    if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setPhase('error')
      setLocalError(t('voiceRecorder.errorUnsupported'))
      return
    }

    if(starting.current)return
    starting.current=true;setOpening(true);onCaptureChange?.(true)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if(!active.current){stream.getTracks().forEach(track=>track.stop());return}
      streamRef.current=stream
      const mimeType = getPreferredMimeType()
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)

      mediaRecorderRef.current = recorder
      chunksRef.current = []
      startAtRef.current = Date.now()
      setSeconds(0)
      setPhase('recording')

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data)
        }
      }

      recorder.onstop = () => {
        if(!active.current)return
        onCaptureChange?.(false)
        clearTimer()
        stopTracks()
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || 'audio/webm' })
        if (!blob.size) {
          setPhase('error')
          setLocalError(t('voiceRecorder.errorNoAudio'))
          return
        }

        const url = URL.createObjectURL(blob)
        const durationSeconds = Math.max(
          0.01,
          Math.round(((Date.now() - startAtRef.current) / 1000) * 100) / 100
        )
        setRecordedBlob(blob)
        recordedBlobRef.current = blob
        setRecordedUrl(url)
        setSeconds(durationSeconds)

        const recordedMimeType = blob.type || 'audio/webm'
        const extension = getFileExtension(recordedMimeType)
        const file = new File([blob], `voice-sample.${extension}`, {
          type: recordedMimeType,
          lastModified: Date.now(),
        })
        setPhase('selected')
        onRecordingSelected({ file, durationSeconds })
      }

      recorder.start()
      timerRef.current = window.setInterval(() => {
        const elapsed = Math.max(0, Math.floor((Date.now() - startAtRef.current) / 1000))
        setSeconds(elapsed)
      }, 250)
    } catch {
      setPhase('error')
      onCaptureChange?.(false)
      setLocalError(t('voiceRecorder.errorPermission'))
      stopTracks()
    } finally { starting.current=false;if(active.current)setOpening(false) }
  }, [clearTimer, onCaptureChange, onClearValidation, onRecordingSelected, resetLocalRecording, stopTracks, t])

  const handleTogglePlayback = useCallback(() => {
    if (!audioRef.current || !playbackUrl) return
    onClearValidation?.()
    if (audioRef.current.paused) {
      void audioRef.current.play()
      setIsPlaying(true)
    } else {
      audioRef.current.pause()
      setIsPlaying(false)
    }
  }, [onClearValidation, playbackUrl])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    const handleEnded = () => {
      setIsPlaying(false)
    }
    const handlePause = () => setIsPlaying(false)
    audio.addEventListener('ended', handleEnded)
    audio.addEventListener('pause', handlePause)
    return () => {
      audio.removeEventListener('ended', handleEnded)
      audio.removeEventListener('pause', handlePause)
    }
  }, [playbackUrl])

  useEffect(() => {
    if (!pendingRecording || recordedBlobRef.current) return

    const restoredUrl = URL.createObjectURL(pendingRecording.file)
    let applied = false
    const frame = window.requestAnimationFrame(() => {
      applied = true
      recordedBlobRef.current = pendingRecording.file
      setRecordedBlob(pendingRecording.file)
      setRecordedUrl(restoredUrl)
      setSeconds(pendingRecording.durationSeconds)
      setPhase('selected')
    })

    return () => {
      window.cancelAnimationFrame(frame)
      if (!applied) URL.revokeObjectURL(restoredUrl)
    }
  }, [pendingRecording])

  useEffect(() => {
    // The selected asset can be restored or replaced by the parent workflow.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSeconds(Math.max(0, Number(existingDurationSeconds) || 0))
  }, [existingAssetId, existingDurationSeconds])

  useEffect(() => {
    return () => {
      clearTimer()
      stopTracks()
      if (recordedUrl) {
        URL.revokeObjectURL(recordedUrl)
      }
    }
  }, [clearTimer, recordedUrl, stopTracks])

  if(compact)return <div className="rounded-xl bg-amber-50/70 p-3.5 text-stone-800">
    <p className="text-[10px] font-bold tracking-wider">READ ALOUD</p>
    <p className="my-2 text-[13px] leading-relaxed sm:text-sm">{PROMPT_TEXT}</p>
    <div className={styles.recordActions}>
      <button type="button" disabled={opening || disabled} onClick={phase==='recording'?stopRecording:handleStartRecording}
        className="inline-flex items-center justify-center gap-2 rounded-xl border border-orange-200 bg-white px-3 py-2 text-xs font-semibold text-amber-900 sm:text-sm">
        {phase==='recording'?<Square size={16}/>:<Mic size={16}/>}
        {phase==='recording'?'Stop recording - '+formatTimer(seconds):opening?'Opening microphone\u2026':recordedBlob?'Record again':'Start recording'}
      </button>
      {onRecordLater && !disabled && !opening && phase !== 'recording' && !recordedBlob && !pendingRecording && (
        <button type="button" className={styles.recordLater} onClick={onRecordLater}>
          I&apos;ll record later
        </button>
      )}
    </div>
    {playbackUrl && <audio controls ref={audioRef} src={playbackUrl} className="mt-3 w-full"/>}
    {combinedError && <p role="alert" className="mt-2 text-sm text-rose-800">{combinedError}</p>}
  </div>

  return (
    <div className="overflow-hidden rounded-2xl border border-orange-100/80 bg-[linear-gradient(145deg,rgba(255,255,255,0.92),rgba(255,246,235,0.78))] shadow-[0_18px_42px_rgba(154,95,38,0.12),inset_0_1px_0_rgba(255,255,255,0.95)] sm:rounded-3xl">
      <div className="border-b border-orange-100/70 px-3.5 py-3 sm:px-5 sm:py-4">
        <div className="mb-2 flex flex-wrap items-center gap-2 sm:mb-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-orange-200/80 bg-orange-50/80 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-orange-700">
            <Sparkles className="h-3.5 w-3.5" />
            {t('voiceRecorder.badge')}
          </div>
        </div>
        <h5 className="text-base font-bold text-slate-950">{t('voiceRecorder.title')}</h5>
      </div>

      <div className="space-y-3 px-3.5 py-3 sm:space-y-4 sm:px-5 sm:py-4">
        <div className="rounded-2xl border border-amber-100/90 bg-gradient-to-br from-amber-50/95 via-white/90 to-orange-50/80 px-3.5 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.94)] sm:rounded-3xl sm:px-4 sm:py-4">
          <div className="mb-2 text-xs font-bold uppercase tracking-wide text-orange-700">{t('voiceRecorder.promptIntro')}</div>
          <p className="text-sm font-semibold leading-6 text-slate-800 sm:leading-7">{PROMPT_TEXT}</p>
        </div>

        <div className="rounded-2xl border border-white/80 bg-white/86 p-3.5 shadow-[0_12px_26px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.94)] sm:rounded-3xl sm:p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div aria-live="polite" className={`text-sm font-semibold ${combinedError ? 'text-red-600' : 'text-slate-800'}`}>{statusText}</div>
              <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                {t('voiceRecorder.secureNote')}
              </div>
            </div>
            <div className={`self-start rounded-2xl border px-4 py-2 font-mono text-lg font-bold shadow-sm ${
              effectivePhase === 'recording'
                ? 'border-red-200 bg-red-50 text-red-600'
                : 'border-orange-100 bg-orange-50/80 text-orange-700'
            }`}>
              {formatTimer(seconds)}
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            {effectivePhase === 'recording' ? (
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={stopRecording}
                className="glass-action-btn glass-action-btn--amber h-11 flex-1 rounded-2xl border-red-200/70 bg-[linear-gradient(135deg,rgba(255,255,255,0.88),rgba(255,245,245,0.74))] text-sm font-semibold text-red-700 shadow-[0_14px_30px_rgba(239,68,68,0.12),inset_0_1px_0_rgba(255,255,255,0.92)] hover:text-red-800 sm:h-12"
              >
                <Square className="mr-2 h-4 w-4" />
                {t('voiceRecorder.stop')}
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={handleStartRecording}
                className="glass-action-btn glass-action-btn--brand h-11 flex-1 rounded-2xl text-sm font-semibold sm:h-12"
              >
                <Mic className="mr-2 h-4 w-4" />
                {recordedBlob || existingAssetId ? t('voiceRecorder.recordAgain') : t('voiceRecorder.startRecording')}
              </Button>
            )}

            {showPlayback ? (
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={handleTogglePlayback}
                disabled={effectivePhase === 'recording'}
                className="glass-action-btn glass-action-btn--neutral h-11 rounded-2xl text-sm font-semibold text-slate-700 sm:h-12 sm:min-w-28"
              >
                {isPlaying ? <Pause className="mr-2 h-4 w-4" /> : <Play className="mr-2 h-4 w-4" />}
                {isPlaying ? t('voiceRecorder.pause') : t('voiceRecorder.play')}
              </Button>
            ) : null}

            {showReset ? (
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() => {
                  onClearValidation?.()
                  setLocalError(null)
                  audioRef.current?.pause()
                  setIsPlaying(false)
                  resetLocalRecording()
                  if (!existingAssetId) {
                    setPhase('idle')
                  } else {
                    setPhase('selected')
                  }
                }}
                disabled={effectivePhase === 'recording'}
                className="glass-action-btn glass-action-btn--neutral h-11 rounded-2xl text-sm font-semibold text-slate-700 sm:h-12 sm:min-w-28"
              >
                <RotateCcw className="mr-2 h-4 w-4" />
                {t('voiceRecorder.reset')}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {combinedError ? (
        <div className="mx-4 mb-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 sm:mx-5">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{combinedError}</span>
        </div>
      ) : null}

      <audio ref={audioRef} src={playbackUrl ?? undefined} preload="metadata" className="hidden" />
    </div>
  )
}
