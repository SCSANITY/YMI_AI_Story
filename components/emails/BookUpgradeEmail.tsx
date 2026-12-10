import * as React from 'react'
import { Link, Section, Text } from '@react-email/components'
import { EmailLayout, emailButtons, emailTheme } from './EmailLayout'

export const BOOK_UPGRADE_SUBJECT = 'Your Hardcover + Voice upgrade is confirmed'

type Props = { bookTitle: string; amount: string; recordingUrl: string }

export function BookUpgradeEmail({ bookTitle, amount, recordingUrl }: Props) {
  const paragraph = { margin: '0 0 16px', color: emailTheme.inkDark, fontFamily: emailTheme.serif, fontSize: '16px', lineHeight: 1.6 }
  return (
    <EmailLayout title={BOOK_UPGRADE_SUBJECT} previewText="Upload your recording while we prepare your new PDF.">
      <Section style={{ maxWidth: '560px', margin: '0 auto' }}>
        <Text style={paragraph}>You’ve upgraded <strong>{bookTitle}</strong> to Hardcover + Voice.</Text>
        <Text style={paragraph}>You paid <strong style={{ fontFamily: emailTheme.num }}>{amount}</strong> for this upgrade.</Text>
        <Text style={paragraph}>Use the link below to add your voice to this book.</Text>
        <Section style={{ textAlign: 'center', margin: '20px 0 24px' }}>
          <Link href={recordingUrl} style={emailButtons.primary}>Upload your recording</Link>
        </Section>
        <Text style={paragraph}>We’re preparing your updated PDF with sound buttons. We’ll email it to you as soon as it’s ready.</Text>
      </Section>
    </EmailLayout>
  )
}
