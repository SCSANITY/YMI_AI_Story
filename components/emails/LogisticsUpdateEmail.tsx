import * as React from 'react'
import { Link, Section, Text } from '@react-email/components'
import { EmailLayout, emailAsset, emailTheme, emailButtons } from './EmailLayout'
import { BookCoverCard, type EmailBook } from './BookCoverCard'
import { OrderAccessNotice } from './OrderAccessNotice'

type LogisticsUpdateEmailProps = {
  orderUrl: string
  status: string
  statusLabel: string
  displayId?: string | null
  orderId?: string
  trackingCarrier?: string | null
  trackingNumber?: string | null
  trackingUrl?: string | null
  note?: string | null
  isTrackingUpdate?: boolean
  books: EmailBook[]
}

export function LogisticsUpdateEmail({
  orderUrl,
  status,
  statusLabel,
  displayId,
  orderId,
  trackingCarrier,
  trackingNumber,
  trackingUrl,
  note,
  isTrackingUpdate = false,
  books,
}: LogisticsUpdateEmailProps) {
  const label = displayId || orderId
  const multiple = books.length > 1 || books[0]?.quantity > 1
  const travel = multiple ? 'Your stories are on their way to a new home.' : 'Your story is travelling\nto its new home.'
  const copy =
    isTrackingUpdate
      ? {
          title: 'Your Shipping Details Were Updated',
          subtitle: 'The tracking information for your YMI Story order has changed.',
          preview: 'Updated tracking information is available for your YMI Story order.',
          coverCaption: travel,
        }
      : status === 'production'
      ? {
          title: 'Your Book is Being Crafted ✦',
          subtitle: 'Your personalized YMI Story book has entered production.',
          preview: 'Your YMI Story book is now being printed.',
          coverCaption: 'Every page is being printed\nwith love and care.',
        }
      : status === 'delivered'
        ? {
            title: multiple ? 'Your Books Have Arrived ✦' : 'Your Book Has Arrived ✦',
            subtitle: 'Your YMI Story order has been delivered.',
            preview: 'Your YMI Story order has been delivered.',
            coverCaption: multiple ? 'We hope these stories become lifelong treasures.' : 'We hope this story becomes\na lifelong treasure.',
          }
        : {
            title: multiple ? 'Your Books Are on the Way ✦' : 'Your Book is On the Way ✦',
            subtitle: 'Your YMI Story order has shipped.',
            preview: 'Your YMI Story order has shipped.',
            coverCaption: travel,
          }

  return (
    <EmailLayout orderCovers previewText={copy.preview} title={copy.title} subtitle={copy.subtitle}>
      {label ? (
        <Text style={styles.orderLine}>
          Order&nbsp;&nbsp;
          <Link href={orderUrl} style={styles.orderLink}>
            {label}&nbsp;→
          </Link>
        </Text>
      ) : null}

      <BookCoverCard books={books} title="Your Storybook" caption={copy.coverCaption} />

      {/* Status card with the team seal stamped on its right edge.
          Outlook ignores background-image and shows the plain card. */}
      <Section className="ym-status"
        style={{
          ...styles.statusCard,
          backgroundImage: `url(${emailAsset('seal.png')})`,
          backgroundRepeat: 'no-repeat',
          backgroundSize: '108px',
          backgroundPosition: 'right 14px center',
        }}
      >
        <Text style={styles.statusEyebrow}>Current Status</Text>
        <Text style={styles.statusLabel}>{statusLabel}</Text>
        {trackingCarrier ? (
          <Text style={styles.detail}>
            <span style={styles.detailLabel}>Carrier:&nbsp;&nbsp;</span>
            {trackingCarrier}
          </Text>
        ) : null}
        {trackingNumber ? (
          <Text style={styles.detail}>
            <span style={styles.detailLabel}>Tracking number:&nbsp;&nbsp;</span>
            <span style={styles.detailNum}>{trackingNumber}</span>
          </Text>
        ) : null}
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </Section>

      {status === 'shipped' ? (
        <Section style={styles.ctaWrap}>
          <Link href={trackingUrl || orderUrl} style={emailButtons.primary}>
            {trackingUrl ? 'Track Shipment' : 'View Order'}
          </Link>
        </Section>
      ) : (
        <Section style={styles.ctaWrap}>
          <Link href={orderUrl} style={emailButtons.primary}>
            Open Order Page
          </Link>
        </Section>
      )}

      <OrderAccessNotice />
    </EmailLayout>
  )
}

const styles: Record<string, React.CSSProperties> = {
  orderLine: {
    margin: '0 0 4px',
    color: emailTheme.ink,
    fontSize: '14px',
    textAlign: 'center',
    fontFamily: emailTheme.serif,
    fontWeight: 600,
  },
  orderLink: {
    color: emailTheme.goldDeep,
    fontSize: '15px',
    fontWeight: 700,
    textDecoration: 'underline',
    fontFamily: emailTheme.num,
    letterSpacing: '0.02em',
  },
  statusCard: {
    margin: '0 0 22px',
    border: `1px solid ${emailTheme.frame}`,
    borderRadius: '12px',
    padding: '18px 18px 16px',
    backgroundColor: emailTheme.parchmentShade,
    textAlign: 'center',
  },
  statusEyebrow: {
    margin: '0 0 8px',
    color: emailTheme.inkSoft,
    fontSize: '12px',
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: '0.14em',
    fontFamily: emailTheme.serif,
  },
  statusLabel: {
    margin: '0 0 8px',
    color: emailTheme.heading,
    fontSize: '24px',
    fontWeight: 600,
    fontFamily: emailTheme.serif,
  },
  detail: {
    margin: '4px 0 0',
    color: emailTheme.ink,
    fontSize: '13.5px',
    lineHeight: 1.55,
    fontFamily: emailTheme.serif,
  },
  detailLabel: {
    fontWeight: 700,
    color: '#7a5c33',
  },
  detailNum: {
    fontFamily: emailTheme.num,
    fontSize: '13px',
    fontWeight: 600,
    color: emailTheme.inkDark,
  },
  note: {
    margin: '12px 0 0',
    color: emailTheme.inkSoft,
    fontSize: '13px',
    lineHeight: 1.6,
    fontStyle: 'italic',
    fontFamily: emailTheme.serif,
  },
  ctaWrap: {
    margin: '0 0 12px',
    textAlign: 'center',
  },
  secondaryCtaWrap: {
    margin: '0 0 8px',
    textAlign: 'center',
  },
}
