import type { ReactNode } from 'react'
import styles from './DedicationIntro.module.css'

type Props = {
  childName?: string | null
  titleId: string
  hintId: string
  badge?: ReactNode
}

export function DedicationIntro({ childName, titleId, hintId, badge }: Props) {
  const name = childName?.trim()
  const title = (
    <h2 className={styles.title} id={titleId}>
      <span className={styles.hearts} aria-hidden="true">💕</span>{' '}
      <span>A Special Message{name && <> for&nbsp;<bdi>{name}</bdi></>}</span>
    </h2>
  )
  return (
    <>
      {badge ? <div className={styles.heading}>{title}{badge}</div> : title}
      <p className={styles.hint} id={hintId}>
        Write a few heartfelt words, a blessing, or a little note just for them. We’ll beautifully print it on a special page at the beginning of their book.
      </p>
    </>
  )
}
