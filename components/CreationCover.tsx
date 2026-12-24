import type { ReactNode } from 'react'
import styles from './CreationCover.module.css'

// Only opt in for a known, untrimmed Preview. The caller retains the image,
// its signed URL lifecycle and all controls. Never infer artwork from a URL.
export function CreationCover({ enabled = true, children }: { enabled?: boolean; children: ReactNode }) {
  if (!enabled) return <>{children}</>
  return (
    <span className={styles.frame} data-creation-cover="">
      <span className={styles.face}>{children}</span>
    </span>
  )
}
