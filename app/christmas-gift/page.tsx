import type { Metadata } from 'next'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { ChristmasGiftBox } from '@/components/christmas-gift/ChristmasGiftBox'

export const metadata: Metadata = {
  title: { absolute: 'The Christmas Gift Box · YMI Story' },
  alternates: { canonical: '/christmas-gift' },
}

export default async function ChristmasGiftPage() {
  const tray = await readFile(path.join(process.cwd(), 'components/christmas-gift/tray.html'), 'utf8')
  return <>
    <link rel="stylesheet" href="/gifts/christmas/box.css" />
    <ChristmasGiftBox tray={tray} />
  </>
}
