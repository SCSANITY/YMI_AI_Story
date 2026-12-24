import { createHash } from 'node:crypto'
import { isGiftCreation } from '@/lib/gift-song'
import { bookPersonalisationLabel } from '@/lib/personalized-book-title'
import { FinalArtifactConflict } from '@/lib/final-review-artifact-paths'
import type { InlineCover } from '@/lib/email-cover'

export function personalisedPdf(creations: unknown) {
  return !isGiftCreation(creations) && bookPersonalisationLabel(creations) === 'Personalise'
}

// A page's array position and page_index need not equal its PDF output_order.
export function frontPageIndex(assets: unknown): number | undefined {
  const pages = (assets as { pages?: { role?: string; page_index?: number }[] } | null)?.pages
  const front = Array.isArray(pages) ? pages.find(page => page?.role === 'final_front_cover') : null
  return front?.page_index
}

type PdfCoverSource = { path: string; approvedSource: string | null; revision: number; job: string }
export type PdfCover = { stamp: string; image?: InlineCover; fallback: 'link' | 'placeholder' }

// Immutable approval paths change on every replacement. Never post the path or client-provided pixels back.
export async function pdfEmailCover(source: PdfCoverSource, read: () => Promise<Buffer>, expected?: string): Promise<PdfCover> {
  const key = createHash('sha256').update(JSON.stringify([source.job, source.revision, source.path, source.approvedSource])).digest('hex')
  if (expected !== undefined && ![key + '.inline', key + '.link', key + '.placeholder'].includes(expected)) {
    throw new FinalArtifactConflict('The approved cover changed. Review the release email again.')
  }
  if (expected === key + '.placeholder') return { stamp: expected, fallback: 'placeholder' }
  if (source.approvedSource && expected !== key + '.link') {
    try {
      const { emailCoverJpeg, inlineCover } = await import('@/lib/email-cover')
      const style = source.approvedSource === 'ai' ? 'bleed' : 'manual'
      const image = inlineCover(await emailCoverJpeg(await read(), 300, style), 1)
      return { stamp: key + '.inline', image, fallback: 'link' }
    } catch {
      // Thumbnail failure must not block release. The approved source still has a signed fallback.
    }
  }
  return { stamp: key + '.link', fallback: 'link' }
}
