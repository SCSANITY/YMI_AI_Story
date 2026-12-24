// Cart uses the normalized personalization object, My Books the saved snapshot.
export function hasPreviewArtwork(jobId: string | null | undefined, snapshot?: object | null) {
  if (typeof jobId !== 'string' || !jobId.trim()) return false
  if (!snapshot || typeof snapshot !== 'object') return true
  if ('edition' in snapshot && snapshot.edition === 'original') return false
  return !('source' in snapshot && snapshot.source === 'christmas-gift')
}
