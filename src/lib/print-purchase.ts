export type PrintPurchase = {
  item: string
  order: string
  displayId: string
  edition: string
  quantity: number
  released: boolean
}

export function choosePrintPurchase(lines: PrintPurchase[], requested?: {item:string; order:string}, chosen?: string) {
  if (chosen) return lines.find(line => line.item === chosen) ?? null
  if (requested) return lines.find(line => line.item === requested.item && line.order === requested.order) ?? null
  const pending = lines.filter(line => !line.released)
  return pending.length === 1 ? pending[0] : lines.length === 1 ? lines[0] : null
}
