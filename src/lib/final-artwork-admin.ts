export type ArtworkPage = {
  page_index: number
  output_order: number
  source: 'cover' | 'gift_cover' | 'face' | 'original'
  state: 'ready' | 'needs_review' | 'rejected' | 'pending' | 'unavailable'
  url: string | null
}

type Receipt = Omit<ArtworkPage, 'url'> & { object_path: string | null }

export async function prepareArtworkPages(rows: Receipt[], sign: (keys: string[]) => Promise<Map<string,string>>) {
  const sorted = [...rows].sort((a,b) => a.output_order - b.output_order)
  if (sorted.length !== 31 || new Set(sorted.map(p => p.page_index)).size !== 31 ||
      sorted.some((p,i) => p.output_order !== i || !Number.isSafeInteger(p.page_index) || p.page_index < 0)) {
    throw new Error('Incomplete book layout')
  }
  const keys = sorted.flatMap(p => p.state === 'ready' && p.object_path ? [p.object_path] : [])
  const urls = keys.length ? await sign(keys) : new Map<string,string>()
  return sorted.map(({object_path, ...p}): ArtworkPage => {
    const url = p.state === 'ready' && object_path ? urls.get(object_path) ?? null : null
    return {...p, url, state: p.state === 'ready' && !url ? 'unavailable' : p.state}
  })
}
