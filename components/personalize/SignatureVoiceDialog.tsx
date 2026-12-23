'use client'

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, Trash2, X } from 'lucide-react'
import methodStyles from './VoiceMethods.module.css'
import { VoiceMethods, type VoiceMethod } from './VoiceMethods'
import { Button } from '@/components/Button'
import { validateUserAssetUpload } from '@/lib/userAssetsStorage'
import { PrivacyReassurance } from '@/components/personalize/PrivacyReassurance'
import type { PendingVoiceRecording } from '@/components/personalize/VoiceRecorderPanel'

const VoiceRecorderPanel = dynamic(
  () => import('@/components/personalize/VoiceRecorderPanel').then((module) => module.VoiceRecorderPanel),
  { ssr: false }
)

type SignatureVoiceDialogProps = {
  open: boolean
  initialMethod?:VoiceMethod
  allowFileUpload?:boolean
  existingAssetId: string | null
  existingSignedUrl: string | null
  existingDurationSeconds: number | null
  pendingRecording: PendingVoiceRecording | null
  validationError: string | null
  isSaving: boolean
  labels: {
    title: string
    description: string
    authorization: string
    required: string
    save: string
    saving: string
    remove: string
    close: string
  }
  onClose: () => void
  onRecordingSelected: (recording: PendingVoiceRecording | null) => void
  onClearValidation: () => void
  onSave: (recording: PendingVoiceRecording,method?:VoiceMethod) => void
  onRemove: () => void
}

export function SignatureVoiceDialog({
  open,
  allowFileUpload=false,initialMethod='record',
  existingAssetId,
  existingSignedUrl,
  existingDurationSeconds,
  pendingRecording,
  validationError,
  isSaving,
  labels,
  onClose,
  onRecordingSelected,
  onClearValidation,
  onSave,
  onRemove,
}: SignatureVoiceDialogProps) {
  const panelRef = useRef<HTMLDivElement | null>(null)
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const isSavingRef = useRef(isSaving)
  const onCloseRef = useRef(onClose)
  const [authorized, setAuthorized] = useState(false)
  const [fileError,setFileError]=useState('')

  const [method,setMethod]=useState<VoiceMethod>(initialMethod)
  const [capturing,setCapturing]=useState(false)
  // Keep the other tab's draft available and protect it from a one-click dismissal.
  const [otherClip, setOtherClip] = useState<PendingVoiceRecording | null>(null)
  const previewFile = pendingRecording?.file
  const attachUploadPreview = useCallback((audio: HTMLAudioElement | null) => {
    if (!audio || !previewFile) return
    const url = URL.createObjectURL(previewFile)
    audio.src = url
    return () => {
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(url)
    }
  }, [previewFile])

  useEffect(() => {
    isSavingRef.current = isSaving
  }, [isSaving])

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open) return

    const body = document.body
    const html = document.documentElement
    const scrollY = window.scrollY
    const previousBodyStyles = {
      left: body.style.left,
      overflow: body.style.overflow,
      position: body.style.position,
      right: body.style.right,
      top: body.style.top,
      width: body.style.width,
    }
    const previousHtmlOverscroll = html.style.overscrollBehavior
    returnFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null

    body.style.position = 'fixed'
    body.style.top = `-${scrollY}px`
    body.style.left = '0'
    body.style.right = '0'
    body.style.width = '100%'
    body.style.overflow = 'hidden'
    html.style.overscrollBehavior = 'none'

    const focusFrame = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus({ preventScroll: true })
    })

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!isSavingRef.current) onCloseRef.current()
        return
      }

      if (event.key !== 'Tab') return
      const panel = panelRef.current
      if (!panel) return
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), audio[controls], [tabindex]:not([tabindex="-1"])'
      )).filter((element) => !element.hasAttribute('hidden'))
      if (focusable.length === 0) return

      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.cancelAnimationFrame(focusFrame)
      document.removeEventListener('keydown', handleKeyDown)
      body.style.position = previousBodyStyles.position
      body.style.top = previousBodyStyles.top
      body.style.left = previousBodyStyles.left
      body.style.right = previousBodyStyles.right
      body.style.width = previousBodyStyles.width
      body.style.overflow = previousBodyStyles.overflow
      html.style.overscrollBehavior = previousHtmlOverscroll
      window.scrollTo({ top: scrollY, left: 0, behavior: 'auto' })
      window.requestAnimationFrame(() => {
        returnFocusRef.current?.focus({ preventScroll: true })
        returnFocusRef.current = null
      })
    }
  }, [open])

  useEffect(() => {
    // Authorization is intentionally per-open and must never carry into a later capture.
    if (open) return
    const frame = window.requestAnimationFrame(() => setAuthorized(false))
    return () => window.cancelAnimationFrame(frame)
  }, [open])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div
      className="fixed inset-0 z-[190] flex items-end justify-center bg-slate-950/55 px-2 pt-12 [padding-bottom:max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSaving) onClose()
      }}
    >
      <div
        ref={panelRef}
        data-materials-dialog={allowFileUpload || undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby="signature-voice-dialog-title"
        aria-describedby="signature-voice-dialog-description"
        data-signature-voice-dialog="true"
        data-mobile-presentation="bottom-sheet"
        className={(allowFileUpload?methodStyles.dialog+" ":"")+"flex max-h-[min(88dvh,760px)] w-full min-w-0 flex-col overflow-hidden rounded-[1.75rem] border border-white/70 bg-[#fffdf9] text-slate-900 shadow-[0_28px_80px_rgba(15,23,42,0.3)] sm:max-h-[calc(100dvh-2rem)] sm:max-w-2xl sm:rounded-[1.5rem]"}
      >
        <div className="relative flex shrink-0 items-start justify-between gap-3 border-b border-amber-100/80 bg-white/95 px-4 pb-3 pt-6 backdrop-blur-xl sm:gap-4 sm:px-6 sm:py-4">
          <span className="absolute left-1/2 top-2 h-1 w-10 -translate-x-1/2 rounded-full bg-slate-300 sm:hidden" aria-hidden="true" />
          <div className={methodStyles.heading + " min-w-0 pr-1"}>
            <h1 id="signature-voice-dialog-title" className="font-serif text-xl font-bold leading-tight text-slate-950 sm:text-2xl">{labels.title}</h1>
            <p id="signature-voice-dialog-description" className={methodStyles.hint + " mt-1 text-sm leading-5 text-slate-600 sm:leading-6"}>{labels.description}</p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className={methodStyles.close + " grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:w-9"}
            aria-label={labels.close}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 sm:px-6 sm:py-5">
          {allowFileUpload && <VoiceMethods mode={method} locked={isSaving || capturing} onChoose={next=>{
            if (next === method) return
            setOtherClip(pendingRecording)
            setMethod(next);setAuthorized(false);setFileError('');onClearValidation()
            onRecordingSelected(otherClip)
          }}/>}
          {method==='record' && <VoiceRecorderPanel disabled={isSaving} compact={allowFileUpload} onCaptureChange={setCapturing}
            onRecordLater={capturing || otherClip ? undefined : onClose}
            existingAssetId={existingAssetId}
            existingSignedUrl={existingSignedUrl}
            existingDurationSeconds={existingDurationSeconds}
            pendingRecording={pendingRecording}
            validationError={validationError}
            onRecordingSelected={(recording) => {
              setAuthorized(false)
              onRecordingSelected(recording)
            }}
            onClearValidation={onClearValidation}
          />}

          {allowFileUpload && method==='upload'?<div className="mt-4 rounded-2xl border border-stone-200 p-4">
            <label htmlFor="material-voice-file" className="text-sm font-semibold">Choose an audio file</label>
            <input id="material-voice-file" type="file" accept="audio/webm,audio/mp4,audio/mpeg,audio/wav,audio/ogg,.m4a,.mp3,.wav,.webm,.ogg,.mp4"
              disabled={isSaving} className="mt-3 block w-full text-sm" onChange={event=>{
                const file=event.target.files?.[0];if(!file)return
                setAuthorized(false);setFileError('');onClearValidation()
                try {
                  const extension=file.name.split('.').pop()?.toLowerCase()
                  const types:Record<string,string>={m4a:'audio/mp4',mp4:'audio/mp4',mp3:'audio/mpeg',wav:'audio/wav',webm:'audio/webm',ogg:'audio/ogg'}
                  const selected=file.type?file:new File([file],file.name,{type:types[extension ?? ''] ?? 'application/octet-stream'})
                  validateUserAssetUpload({assetType:'voice_sample',contentType:selected.type,sizeBytes:selected.size})
                  // The existing server confirmation inspects real audio duration.
                  onRecordingSelected({file:selected,durationSeconds:0})
                }catch(error){onRecordingSelected(null);setFileError(error instanceof Error?error.message:'Please choose a supported audio file.')}
              }}/>
            <p className="mt-2 text-xs text-slate-600">Your file stays on this device until you consent and choose Upload recording.</p>
            {previewFile && <audio ref={attachUploadPreview} controls className="mt-3 w-full" aria-label="Preview selected recording"/>}
            {(fileError || validationError)?<p role="alert" className="mt-2 text-xs text-rose-700">{fileError || validationError}</p>:null}
          </div>:null}
          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl border border-amber-100 bg-amber-50/55 p-3.5 text-sm leading-5 text-slate-700 sm:mt-5 sm:p-4 sm:leading-6">
            <input type="checkbox" disabled={isSaving} checked={authorized} onChange={(event) => setAuthorized(event.target.checked)} aria-required="true" className="mt-1 h-5 w-5 shrink-0 rounded border-slate-300 text-amber-600 focus:ring-amber-500 sm:h-4 sm:w-4" />
            <span>
              <span className="mb-1 block text-xs font-extrabold uppercase tracking-[0.12em] text-amber-700">{labels.required}</span>
              <span className="font-semibold text-slate-900">{labels.authorization}</span>
            </span>
          </label>
          <div className="mt-3"><PrivacyReassurance /></div>
        </div>

        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-amber-100/80 bg-white/96 px-4 py-3 shadow-[0_-12px_28px_rgba(92,43,10,0.07)] sm:flex-row sm:justify-between sm:gap-3 sm:px-6 sm:py-4">
          {existingAssetId ? (
            <Button type="button" variant="ghost" onClick={onRemove} disabled={isSaving} className="text-red-700">
              <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
              {labels.remove}
            </Button>
          ) : <button type="button" disabled={isSaving} onClick={onClose} className="px-4 text-sm text-stone-700">Cancel</button>}
          <Button type="button" onClick={() => pendingRecording && onSave(pendingRecording,method)} disabled={!pendingRecording || !authorized || isSaving} className="glass-action-btn glass-action-btn--brand min-h-12 w-full rounded-2xl px-7 sm:w-auto">
            {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {isSaving ? labels.saving : labels.save}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  )
}
