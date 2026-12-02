export function isGiftCreation(creations: unknown) {
  const creation = Array.isArray(creations) ? creations[0] : creations
  return creation?.customize_snapshot?.source === 'christmas-gift'
}

export type GiftSongAttention = 'MP3 needed' | 'Choose song'

export function canEditGiftSong(book: { print_released_at: string | null; released_at: string | null; proof_draft_open: boolean | null }) {
  return !book.print_released_at && (!book.released_at || !!book.proof_draft_open)
}

export function giftSongAttention(song: { editable: boolean; current: string | null; published: string | null }): GiftSongAttention | null {
  if (!song.editable || song.current) return null
  return song.published ? 'Choose song' : 'MP3 needed'
}

export function scopedSongPath(value: unknown, orderId: string, finalJobId: string) {
  const prefix = `orders/${orderId}/final/books/${finalJobId}/song/`
  if (typeof value !== 'string' || !value.startsWith(prefix)) return null
  return /^[1-9]\d*\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.mp3$/.test(value.slice(prefix.length))
    ? value
    : null
}
