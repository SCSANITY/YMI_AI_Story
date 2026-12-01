export function isGiftCreation(creations: unknown) {
  const creation = Array.isArray(creations) ? creations[0] : creations
  return creation?.customize_snapshot?.source === 'christmas-gift'
}

export function scopedSongPath(value: unknown, orderId: string, finalJobId: string) {
  const prefix = `orders/${orderId}/final/books/${finalJobId}/song/`
  if (typeof value !== 'string' || !value.startsWith(prefix)) return null
  return /^[1-9]\d*\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.mp3$/.test(value.slice(prefix.length))
    ? value
    : null
}
