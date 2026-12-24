import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { EmailBook } from '@/components/emails/BookCoverCard'

type Width = 300 | 372 | 464
export type InlineCover = { content: Buffer; contentId: string; contentType: 'image/jpeg'; filename: string }

async function decorations(size: Width) {
  const logo = await readFile(join(process.cwd(), 'public', 'logo.webp'))
  const alpha = await sharp(logo).resize(Math.round(size * .09)).ensureAlpha().extractChannel(3)
    .raw().toBuffer({ resolveWithObject: true })
  const { width, height } = alpha.info
  const mark = await sharp({ create: { width, height, channels: 3, background: 'white' } })
    .joinChannel(alpha.data, { raw: { width, height, channels: 1 } }).png().toBuffer()
  // Bake the spine and paper into the JPEG. Email clients need only a plain img.
  const spine = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
    <defs><linearGradient id="spine">
      <stop stop-color="#100b23" stop-opacity=".4"/><stop offset=".022" stop-color="white" stop-opacity=".13"/>
      <stop offset=".042" stop-color="#231623" stop-opacity=".3"/><stop offset=".052" stop-color="white" stop-opacity=".2"/>
      <stop offset=".08" stop-opacity="0"/>
    </linearGradient></defs><rect width="100" height="100" fill="url(#spine)"/>
    <path fill="#f7f0dd" d="M0 99H100V100H0Z"/><path fill="#b7a489" d="M0 99.75H100V100H0Z"/>
  </svg>`)
  return [{ input: spine }, { input: mark, left: size - width - Math.round(.045 * size), top: size - height - Math.round(.04 * size) }]
}

const effects = new Map<Width, ReturnType<typeof decorations>>()

export async function emailCoverJpeg(input: Buffer, size: Width, style: 'bleed' | 'manual') {
  const image = sharp(input, { failOn: 'error', limitInputPixels: 45_000_000 })
  const { width, height, format, pages } = await image.metadata()
  if (!['png', 'webp', 'jpeg'].includes(format) || (pages ?? 1) > 1) throw Error('Unsupported cover')
  if (style === 'manual') {
    return image.rotate().resize({ width: size, withoutEnlargement: true }).flatten({ background: '#fff' })
      .jpeg({ quality: 82 }).toBuffer()
  }
  if (Math.abs(width - height) > width * .02) throw Error('Unrecognised cover framing')
  const edge = Math.round(Math.min(width, height) * .73)
  image.rotate().extract({ left: Math.floor((width - edge) / 2), top: Math.floor((height - edge) / 2), width: edge, height: edge })
    .resize(size, size).flatten({ background: '#fff' })
  // Cache only the three sizes of public decorations, never customer images.
  const layers = effects.get(size) ?? decorations(size).catch(() => { effects.delete(size); return [] })
  effects.set(size, layers)
  const overlays = await layers
  if (overlays.length) image.composite(overlays)
  return image.jpeg({ quality: 82 }).toBuffer()
}

export function inlineCover(content: Buffer, index: number): InlineCover {
  return { content, contentId: 'ymi-cover-' + index, contentType: 'image/jpeg', filename: 'book-' + index + '.jpg' }
}

// Only the existing server-signed Preview URL is eligible. No redirects, arbitrary hosts or service credentials.
function trustedSource(url: string) {
  let source: URL
  const origin = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  try {
    source = new URL(url)
    if (!origin || source.protocol !== 'https:' || source.origin !== new URL(origin).origin ||
        source.username || source.password || !source.pathname.startsWith('/storage/v1/object/sign/raw-private/') ||
        !source.searchParams.get('token')) return null
  } catch { return null }
  return source
}

async function readPreview(source: URL, signal: AbortSignal) {
  const response = await fetch(source, { redirect: 'error', cache: 'no-store', signal })
  if (!response.ok || !response.body) throw Error('Preview unavailable')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return Buffer.concat(chunks)
    total += value.length
    if (total > 4 * 1024 * 1024) {
      await reader.cancel()
      throw Error('Preview too large')
    }
    chunks.push(value)
  }
}

export async function prepareBookCovers<T extends EmailBook>(books: T[]) {
  const size = books.length > 1 ? 372 : 464
  const sources = books.map(book => book.previewCover && book.coverImageUrl ? trustedSource(book.coverImageUrl) : null)
  const unique = [...new Map(sources.flatMap(source => source ? [[source.pathname, source] as const] : [])).values()]
  const images = new Map<string, InlineCover>()
  if (unique.length) {
    const signal = AbortSignal.timeout(4000)
    let bytes = 0
    // Keep memory bounded even for unusually large orders. Preserve signed URLs beyond the budget.
    for (let i = 0; i < unique.length && !signal.aborted && bytes < 2_000_000; i += 2) {
      const batch = await Promise.all(unique.slice(i, i + 2).map(async url => {
        try { return await emailCoverJpeg(await readPreview(url, signal), size, 'bleed') }
        catch { return null }
      }))
      batch.forEach((jpeg, offset) => {
        if (!jpeg || bytes + jpeg.length > 2_000_000) return
        images.set(unique[i + offset].pathname, inlineCover(jpeg, i + offset + 1))
        bytes += jpeg.length
      })
    }
  }
  return {
    attachments: [...images.values()],
    books: books.map((book, index) => {
      const source = sources[index]
      const image = source && images.get(source.pathname)
      return image ? { ...book, coverImageUrl: 'cid:' + image.contentId } : book
    }),
  }
}
