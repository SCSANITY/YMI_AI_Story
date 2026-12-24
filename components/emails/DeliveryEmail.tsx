import { readReleaseBody } from '@/lib/release-mail-body'
import { EditedReleaseBody } from './EditedReleaseBody'
import type { UpgradeOffer } from '@/lib/book-upgrade-offer'
import * as React from 'react'
import { Heading, Img, Link, Section, Text } from '@react-email/components'
import { bookOutline, EmailLayout, SignoffStamp, emailAsset, emailTheme, emailButtons } from './EmailLayout'
import { OrderAccessNotice } from './OrderAccessNotice'

export { PDF_DELIVERY_PREVIEW_SUBJECT } from '@/lib/order-email-subjects'

type DeliveryEmailProps = {
  pdfOnly?: boolean
  standardPhysical?: boolean
  editorSource?: boolean
  personalNote?: string
  orderUrl: string
  displayId?: string | null
  orderId?: string
  songDownloadUrl?: string
  downloadUrl?: string
  coverImageUrl?: string
  firstName?: string | null
  upgradeOffer?: UpgradeOffer | null
  voiceUpgradeUrl?: string
  voiceMaterialsUrl?: string
  privacyUrl?: string
}

export function DeliveryEmail({
  songDownloadUrl, pdfOnly, standardPhysical, editorSource, personalNote, orderUrl, displayId, orderId, downloadUrl, coverImageUrl, firstName, upgradeOffer, voiceUpgradeUrl, voiceMaterialsUrl, privacyUrl,
}: DeliveryEmailProps) {
  const homeUrl = editorSource ? '#home' : 'https://www.ymistory.com/'
  const label = displayId || orderId
  const name = firstName?.trim()
  const bookDescription = standardPhysical ? 'storybook' : 'personalised storybook'
  const downloadAccess = <>This download link is valid for <strong>72 hours</strong>. To download your PDF again anytime, create an account and sign in using your order email address, then follow the <Link href={orderUrl} style={styles.orderLink}>Open Your Order Page</Link> link.</>
  const editedBody = readReleaseBody(personalNote,'pdf')
  if (songDownloadUrl) return (
    <EmailLayout title="Your Christmas book and song are ready" previewText="Download your personalised storybook and Christmas song.">
      <div data-release-body={editorSource ? 'source' : undefined}>
        {editedBody ? <EditedReleaseBody document={editedBody} pdf cover={coverImageUrl} links={{pdf:downloadUrl,song:songDownloadUrl,order:orderUrl}} /> : <>
          <Text style={styles.paragraph}>{name ? `Dear ${name},` : 'Hello,'}</Text>
          {personalNote && <Text style={styles.paragraph}>{personalNote}</Text>}
          <Text style={styles.paragraph}>Your personalised Christmas storybook and song are ready to download.</Text>
          <Section style={styles.ctaWrap}><Link href={downloadUrl} style={emailButtons.primary}>Download your storybook (PDF)</Link></Section>
          <Section style={styles.ctaWrap}><Link href={songDownloadUrl} style={emailButtons.secondary}>Download your Christmas song</Link></Section>
          <Text style={styles.paragraph}>Both links are valid for 72 hours. Sign in with your order email address and <Link href={orderUrl}>open your order page</Link> to download them again.</Text>
          {!pdfOnly && <Text style={styles.paragraph}>Please review your book and song and reply within 48 hours if anything needs changing before printing.</Text>}
          <SignoffStamp simple />
        </>}
      </div>
    </EmailLayout>
  )
  return (
    <EmailLayout
      previewText={pdfOnly ? 'Your Storybook is ready to download.' : standardPhysical ? 'Your PDF is ready. Please check the details before printing.' : 'Your personalised PDF is ready. Please check the details before printing.'}
      title={voiceUpgradeUrl || voiceMaterialsUrl ? 'Your YMI Story Preview Is Ready' : 'Your Book Is Ready'}
      subtitle={pdfOnly ? 'Your Storybook is ready to download.' : `Your ${bookDescription} is ready for a final look before printing.`}
    >
      <div data-release-body={editorSource ? "source" : undefined}>
      {editedBody ? <EditedReleaseBody document={editedBody} pdf cover={coverImageUrl} links={{home:pdfOnly ? homeUrl : undefined,pdf:downloadUrl,order:orderUrl,materials:voiceMaterialsUrl,privacy:privacyUrl,upgrade:voiceUpgradeUrl}} /> : <>
      {label ? (
        <Text style={styles.orderLine}>
          Order&nbsp;{label}
        </Text>
      ) : null}
      <Text style={styles.paragraph}>{name ? `Dear ${name},` : 'Hello,'}</Text>
      {personalNote && !(voiceMaterialsUrl && personalNote === 'Thank you for choosing our Signature Voice Version. The digital preview of your order is ready!') ? (
        <Text style={{ ...styles.paragraph, whiteSpace: 'pre-line' }}>{personalNote}</Text>
      ) : pdfOnly ? (
        <Text style={styles.paragraph}>Thank you for choosing YMI Story. Your digital Storybook is ready!</Text>
      ) : voiceMaterialsUrl ? (
        <Text style={styles.paragraph}>
          Thank you for choosing our <strong>Signature Voice Version</strong>. The digital preview of your order is ready!
        </Text>
      ) : (
        <Text style={styles.paragraph}>
          {`Thank you for choosing YMI Story. The digital preview of your ${bookDescription} is ready!`}
        </Text>
      )}

      <Section style={styles.cover}>
        <Img
          src={coverImageUrl || emailAsset('cover-placeholder.png')}
          alt={coverImageUrl ? ((pdfOnly || standardPhysical) ? 'Your Storybook cover' : 'Your personalised book cover') : 'Your book cover will appear here'}
          width="150"
          style={{ ...styles.coverImage, ...bookOutline(coverImageUrl) }}
        />
        <Text style={styles.coverCaption}>{standardPhysical ? 'Your storybook cover' : 'A story made just for your little one.'}</Text>
      </Section>

      {downloadUrl ? (
        <Section style={styles.ctaWrap}>
          <Link href={downloadUrl} style={emailButtons.primary}>{pdfOnly ? 'Download Your Storybook (PDF)' : 'View Your Preview (PDF)'}</Link>
          {!pdfOnly && !standardPhysical && <Text style={{ ...styles.coverCaption, margin: '10px 0 0' }}>This download link is valid for 72 hours.</Text>}
        </Section>
      ) : null}
      {pdfOnly ? <>
        <Text style={{ ...bodyText, lineHeight: 1.55, margin: '14px 0 22px' }}>
          {downloadAccess}
        </Text>
        <Text style={styles.digitalClosing}>Love the story? <Link href={homeUrl} style={styles.orderLink}>Visit our website</Link> to explore the Hardcover and Signature Voice Versions for a richer reading experience.</Text>
        <Text style={styles.digitalClosing}>We hope you enjoy sharing this story. More adventures await at YMI Story, bringing reading joy and discovery as your little one grows.</Text>
        <SignoffStamp simple />
      </> : <>
      <Section style={styles.reviewBox}>
        <Text style={styles.eyebrow}>BEFORE WE PRINT</Text>
        <Text style={styles.sectionParagraph}>
          Please take a moment to review your book preview. If anything needs correcting,{' '}
          <strong>{voiceUpgradeUrl && upgradeOffer
            ? <>reply to this email within {previewHours} hours of receiving it.</>
            : 'reply to this email within 48 hours of receiving it.'}</strong>
        </Text>
        <Text style={styles.sectionParagraph}>
          {standardPhysical ? downloadAccess : <>
            <Link href={orderUrl} style={styles.orderLink}>Open Your Order Page</Link>{' '}
            to review the special message to be printed in your child&apos;s book and update it if available.
          </>}
        </Text>
        <Text style={styles.boxText}>
          We&apos;ll then proceed to printing. <strong>Once printing begins, no further changes can be made to the printed book.</strong>
        </Text>
      </Section>

      {voiceMaterialsUrl ? (
        <Section style={styles.voiceBox}>
          <Heading as="h2" style={styles.offerHeading}>{standardPhysical ? 'Your Voice Recording' : 'Your Voice Recording & Special Message'}</Heading>
          {standardPhysical ? (
            <Text style={styles.sectionParagraph}>
              Would you like your child to hear the story in your voice? Please upload a short voice sample within 48 hours of receiving this email.
              With your permission, we’ll use it to create the narration for your book.
            </Text>
          ) : <ul style={styles.features}>
            <li style={styles.feature}>Upload your <strong>voice sample</strong> if you haven&apos;t sent one yet.</li>
            <li style={styles.feature}>
              You can also replace your recording or update your <strong>special message for your child</strong> if updates are available.
            </li>
          </ul>}
          <Section style={styles.ctaWrap}>
            <Link href={voiceMaterialsUrl} style={emailButtons.secondary}>{standardPhysical ? 'Manage Your Voice Recording' : 'Update Your Voice Recording & Special Message'}</Link>
          </Section>
          <Text style={styles.sectionParagraph}>
            {standardPhysical ? 'If you’ve already uploaded a recording and are happy with it, you’re all set.' : "If you've already submitted both and are happy with them, no action is needed."}
          </Text>
          {!standardPhysical && <Text style={styles.sectionParagraph}>
            With your permission, we&apos;ll use your voice sample to create full-story narration. If you haven&apos;t sent a sample,
            please upload one so we can finish your Signature Voice book. You can also record directly in the book when it arrives.
          </Text>}
          <Text style={styles.voicePrivacy}>
            Your uploaded recording will be used only for the books covered by your consent.
            {privacyUrl ? <> See our <Link href={privacyUrl} style={styles.orderLink}>Privacy Policy</Link> for retention details.</> : null}
          </Text>
        </Section>
      ) : null}

      {voiceUpgradeUrl && upgradeOffer ? (
        <Section style={styles.offerBox}>
          <Heading as="h2" style={styles.offerHeading}>Your Voice. Their Story. A Keepsake to Treasure.</Heading>
          <Text style={styles.sectionParagraph}>
            Record your own narration and a heartfelt message directly in the book. Let your little one hear your voice anytime, anywhere—and keep a piece of your love as they grow.
          </Text>
          <Text style={{ ...styles.boxText, marginTop: '14px' }}>
            Upgrade to the <strong>Signature Voice Version</strong> to enjoy:
          </Text>
          <ul style={{ ...styles.features, marginTop: '8px' }}>
            <li style={styles.feature}><strong>Record &amp; replay:</strong> You and your little one can record directly in the book and hear your own storytelling come to life.</li>
            <li style={styles.feature}><strong>A special message button:</strong> Keep a personal greeting or loving words to listen to again.</li>
            <li style={styles.feature}><strong>Press to listen:</strong> Play each page or the full story using buttons in the book—completely screen-free.</li>
            <li style={styles.feature}><strong>Recharge &amp; save:</strong> USB-C charging, with a computer connection to edit and save recordings.</li>
          </ul>
          <Text style={{ ...styles.boxText, borderTop: '1px solid #ead5b8', paddingTop: '14px', marginTop: '16px' }}>
            As a thank-you for your support,<br />
            enjoy an <strong>Exclusive Launch Offer at a Special Upgrade Price</strong>.
          </Text>
          <Section style={styles.offerCtaWrap}>
            <Text style={{ ...styles.boxText, margin: '16px 0 10px', color: '#7b450e', textAlign: 'center' }}><strong>[Upgrade to Signature Voice · Special Offer]</strong></Text>
            <Link href={voiceUpgradeUrl} style={emailButtons.primary}>Review Voice Upgrade</Link>
            <Text style={{ ...styles.offerTerm, textAlign: 'center', margin: '12px 0 0' }}>This offer is available within your <strong>{previewHours}-hour preview period</strong>.</Text>
          </Section>
          <Text style={{ ...styles.boxText, margin: '16px 0 10px' }}><strong>If you’ve completed your upgrade or are ready for us to print, kindly reply to this email so we can arrange printing as soon as possible.</strong></Text>
          <Text style={styles.boxText}>We look forward to bringing your voice into the stories they’ll treasure.</Text>
        </Section>
      ) : voiceUpgradeUrl ? (
        <Section style={styles.offerBox}>
          <Text style={styles.eyebrow}>EXCLUSIVE LAUNCH OFFER</Text>
          <Heading as="h2" style={styles.offerHeading}>Your voice. Their story. A keepsake to treasure.</Heading>
          <Text style={styles.boxText}>
            Upgrade your Hardcover to Signature Voice and let your little one hear your narration and a heartfelt message, straight from the book.
          </Text>
          <ul style={styles.features}>
            <li style={styles.feature}><strong>Record &amp; replay</strong> — Tell the story together and listen to your own narration right from the book.</li>
            <li style={styles.feature}><strong>A special message button</strong> — Save a personal greeting or a few loving words to hear again.</li>
            <li style={styles.feature}><strong>Press to listen</strong> — Play individual pages or the whole story, with adjustable volume.</li>
            <li style={styles.feature}><strong>Made for screen-free listening</strong> — Recharge with USB-C, or connect to a computer to edit and save recordings.</li>
          </ul>
          <Text style={styles.offerTerm}>
            As a thank-you for choosing YMI Story, enjoy a special launch price during your 48-hour preview period.
          </Text>
          <Section style={styles.offerCtaWrap}>
            <Link href={voiceUpgradeUrl} style={emailButtons.primary}>Upgrade to Signature Voice · Special Offer</Link>
          </Section>
        </Section>
      ) : null}

      <OrderAccessNotice />
      {voiceMaterialsUrl ? (
        <Text style={styles.paragraph}>We look forward to creating stories your family can listen to, share and treasure.</Text>
      ) : null}
      <SignoffStamp />

      <Text style={styles.note}>
        You can always re-download your book from your order page.
        {downloadUrl ? ' This download link is unique to your order — please keep it private.' : ''}
      </Text>
      </>}
      </>}
      </div>
    </EmailLayout>
  )
}

// Georgia uses descending figures. Match the numeric face used elsewhere in the email.
const previewHours = <span style={{ fontFamily: emailTheme.num, fontVariantNumeric: 'lining-nums' }}>48</span>

const bodyText: React.CSSProperties = {
  color: emailTheme.inkDark,
  fontFamily: emailTheme.serif,
  fontSize: '15px',
  lineHeight: 1.48,
  margin: 0,
}

const insetBox: React.CSSProperties = {
  backgroundColor: emailTheme.parchmentShade,
  border: '1px solid #ecd6ab',
  borderRadius: '10px',
  padding: '14px 16px',
  boxSizing: 'border-box',
}

const styles: Record<string, React.CSSProperties> = {
  orderLine: { ...bodyText, fontSize: '13px', margin: '0 0 14px' },
  orderLink: { color: '#93500b', textDecoration: 'underline' },
  paragraph: { ...bodyText, fontSize: '17px', margin: '0 0 12px' },
  digitalClosing: { ...bodyText, fontSize: '17px', margin: '0 0 14px' },
  cover: { ...insetBox, margin: '18px auto', maxWidth: '250px', textAlign: 'center' },
  coverImage: { margin: '0 auto 8px', maxWidth: '100%', height: 'auto', borderRadius: '6px' },
  coverCaption: { ...bodyText, fontSize: '14px', fontStyle: 'italic' },
  ctaWrap: { margin: '0 0 10px', textAlign: 'center' },
  reviewBox: insetBox,
  boxText: bodyText,
  sectionParagraph: { ...bodyText, margin: '0 0 8px' },
  voiceBox: { ...insetBox, margin: '16px 0', padding: '19px 17px' },
  voicePrivacy: { ...bodyText, fontSize: '13px', color: emailTheme.inkSoft },
  eyebrow: { color: '#8b4508', fontFamily: emailTheme.sans, fontSize: '10px', letterSpacing: '0.13em', margin: '0 0 7px', fontWeight: 700 },
  offerBox: { ...insetBox, backgroundColor: '#fff6e8', borderColor: '#e4ad60', margin: '16px 0', padding: '19px 17px' },
  offerHeading: { color: '#7b450e', fontFamily: emailTheme.serif, fontSize: '23px', lineHeight: 1.22, margin: '0 0 10px' },
  features: { margin: '12px 0 10px', paddingLeft: '18px' },
  feature: { ...bodyText, fontSize: '14px', margin: '0 0 7px' },
  offerTerm: { ...bodyText, fontSize: '14px', margin: '0 0 12px' },
  offerCtaWrap: { textAlign: 'center' },
  note: { ...bodyText, color: emailTheme.inkSoft, fontSize: '12.5px', textAlign: 'center', fontStyle: 'italic' },
}
