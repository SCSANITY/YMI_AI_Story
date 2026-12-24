import Image from 'next/image'
import { CreationCover } from '@/components/CreationCover'
import { ArrowRight, BookOpen, Expand, X } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import type {
  ActivityDetail,
  ActivityRow,
} from '@/lib/admin-operational-analytics'

export function PreviewThumbnail({ src }: { src?: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <span data-cover-slot="" className="aa-cover">
      {src && !failed ? (
        <CreationCover>
          <Image
            unoptimized
            alt=""
            src={src}
            width={36}
            height={36}
            loading="lazy"
            onError={() => setFailed(true)}
          />
        </CreationCover>
      ) : (
        <BookOpen size={16} />
      )}
    </span>
  )
}

function Picture({
  src,
  label,
  empty,
  retry,
  enlarge,
}: {
  src?: string
  label: string
  empty?: string
  retry: () => void
  enlarge: (src: string, label: string) => void
}) {
  const [failed, setFailed] = useState(false)
  if (!src || failed)
    return (
      <div className="aa-missing">
        {empty || label + ' unavailable'}
        {!empty && <button onClick={retry}>Reload images</button>}
      </div>
    )
  return (
    <button
      className="aa-picture"
      onClick={() => enlarge(src, label)}
      aria-label={'Enlarge ' + label}
    >
      <Image
        unoptimized
        width={400}
        height={400}
        alt={label}
        src={src}
        onError={() => setFailed(true)}
      />
      <Expand size={16} />
      <span>{label}</span>
    </button>
  )
}

export function PreviewComparison({
  row,
  badge,
  media,
  loading,
  page,
  onSelect,
  retry,
}: {
  row: ActivityRow
  badge: ReactNode
  media: ActivityDetail['media']
  loading: boolean
  page: number
  onSelect: (page: number) => void
  retry: () => void
}) {
  const [zoom, setZoom] = useState<{ src: string; label: string }>()
  const dialog = useRef<HTMLDialogElement>(null)
  const spread = media?.spreads[page - 1]
  function enlarge(src: string, label: string) {
    setZoom({ src, label })
    dialog.current?.showModal()
  }
  function picture(src: string | undefined, label: string, empty?: string) {
    return (
      <Picture key={label + src} {...{ src, label, empty, retry, enlarge }} />
    )
  }
  const missing =
    row.status === 'In progress'
      ? 'Generating cover…'
      : ['Failed', 'Cancelled'].includes(row.status)
        ? 'No cover generated'
        : undefined
  return (
    <section className="aa-detail-title aa-comparison">
      <div className="aa-comparison-heading">
        <h3>{row.title}</h3>
        {badge}
      </div>
      {loading ? (
        <div className="aa-media-loading" aria-hidden="true" />
      ) : (
        media && (
          <>
            {spread ? (
              <div className="aa-spread">
                {picture(spread.left, 'Left page')}
                {picture(spread.right, 'Right page')}
              </div>
            ) : (
              <div className="aa-pair">
                {picture(media.photo, 'Uploaded photo')}
                <ArrowRight size={18} />
                {picture(row.image, 'Preview cover', missing)}
              </div>
            )}
            {media.spreads.length > 0 && (
              <div className="aa-pages" role="group" aria-label="Preview pages">
                {['Cover', ...media.spreads.map((s) => s.label)].map(
                  (label, i) => (
                    <button
                      key={i}
                      aria-pressed={i === (spread ? page : 0)}
                      onClick={() => onSelect(i)}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>
            )}
          </>
        )
      )}
      <dialog
        ref={dialog}
        className="aa-enlarged"
        aria-label={zoom?.label}
        onCancel={(event) => event.stopPropagation()}
        onClose={() => setZoom(undefined)}
        onClick={(event) => {
          if (event.target === dialog.current) dialog.current.close()
        }}
      >
        <header>
          {zoom?.label}
          <button
            aria-label="Close image"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </header>
        {zoom && (
          <Image
            unoptimized
            width={1024}
            height={1024}
            src={zoom.src}
            alt={zoom.label}
          />
        )}
      </dialog>
    </section>
  )
}
