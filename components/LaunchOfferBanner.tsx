import type { CSSProperties } from 'react'
import Image from 'next/image'
import shippingSticker from '../public/home-shipping-sticker.webp'
import styles from './LaunchOfferBanner.module.css'
import { getMultiBookOfferBadgeLabel, type MultiBookOfferRule } from '@/lib/multi-book-offer-core'

// Home-only launch banner. Rendered by the server home page with the rule
// already read server-side; emits the --launch-banner-h geometry variable in
// the initial HTML so the navbar/hero offsets are stable from first paint.

export function LaunchOfferBanner({ rule }: { rule: MultiBookOfferRule | null }) {
  const bookOffer = rule?.enabled
    ? `, ${rule.effectType === 'fixed_amount' ? 'US' : ''}${getMultiBookOfferBadgeLabel(rule)} ${rule.minItems}+ Books`
    : ''
  const offers = `60% OFF Shipping${bookOffer}!`
  const desktopCopy = `🎉 Celebrate Our New Launch! Enjoy ${offers}`
  const mobileCopy = `🎉 ${offers}`
  return (
    <>
      <style>{':root{--launch-banner-h:36px}@media (max-width:767px){:root{--launch-banner-h:32px}}'}</style>
      <Image className={styles.shippingSticker} src={shippingSticker} alt="" draggable={false} unoptimized />
      <div className={styles.bar} role="note">
        <div className={styles.track} style={{
          '--desktop-offer': JSON.stringify(desktopCopy),
          '--mobile-offer': JSON.stringify(mobileCopy),
        } as CSSProperties}>
          {[0, 1].map(group => (
            <div key={group} className={styles.group} aria-hidden={group === 1 || undefined}>
              {Array.from({ length: 6 }, (_, i) => (
                <span key={i} className={styles.tile}>
                  {group === 0 && i === 0 ? (
                    <b>🎉 <span className={styles.intro}>Celebrate Our New Launch! Enjoy </span>{offers}</b>
                  ) : <b aria-hidden className={styles.copy} />}
                  <i aria-hidden>✦</i>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
