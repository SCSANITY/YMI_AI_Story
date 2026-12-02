'use client'

import { useEffect, useRef } from 'react'
import { GiftPolicyReader } from './GiftPolicyReader'
import { mountGiftBox } from './mount-gift-box'

export function ChristmasGiftBox({ tray }: { tray: string }) {
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = container.current
    if (!element) return
    const dispose = mountGiftBox(element)
    return () => {
      dispose()
      // Reattach fresh controls if React remounts the approved static scene.
      element.innerHTML = tray
    }
  }, [tray])
  return <><div ref={container} dangerouslySetInnerHTML={{ __html: tray }} /><GiftPolicyReader tray={container} /></>
}
