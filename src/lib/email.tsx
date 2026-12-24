import type { EmailBook } from '@/components/emails/BookCoverCard'
import type { InlineCover } from '@/lib/email-cover'
import { ORDER_CONFIRMATION_SUBJECT, pdfDeliverySubject, logisticsSubject } from '@/lib/order-email-subjects'
import { releaseRenderNote } from '@/lib/release-template-snapshot'
import {hasBookMaterialFields} from '@/lib/order-materials'
import {distinctMaterialNames} from '@/lib/order-materials-client'
import { loadTrustedOrderMaterials,issueOrderMaterialLink } from '@/lib/order-materials-server'
import { createHash } from 'node:crypto'
import React from 'react'
import { Resend } from 'resend'
import { buildOtpEmailText, OtpEmail } from '@/components/emails/OtpEmail'
import {
  OrderReceiptEmail,
  type ReceiptAddress,
  type ReceiptItem,
} from '@/components/emails/OrderReceiptEmail'
import { DeliveryEmail } from '@/components/emails/DeliveryEmail'
import { buildPdfDeliveryLink } from '@/lib/pdf-delivery-link'
import { buildCartReminderText, CartReminderEmail, CART_REMINDER_SUBJECT } from '@/components/emails/CartReminderEmail'
import {
  AbandonmentEmail,
  buildAbandonmentEmailCopy,
} from '@/components/emails/AbandonmentEmail'
import type { ReminderStage } from '@/lib/unpaid-reminders'
import type { purchasedLineEdition } from '@/lib/package-pricing'
import { SITE_URL } from '@/lib/seo'
import { LogisticsUpdateEmail } from '@/components/emails/LogisticsUpdateEmail'
import { PrintReleasedEmail, PRINT_RELEASED_SUBJECT } from '@/components/emails/PrintReleasedEmail'
import { BookUpgradeEmail, BOOK_UPGRADE_SUBJECT } from '@/components/emails/BookUpgradeEmail'
import { CheckoutCurrency, normalizeCheckoutCurrency } from '@/lib/locale-pricing'
import {
  buildSupportReplyEmailText,
  SupportReplyEmail,
} from '@/components/emails/SupportReplyEmail'
import {
  buildKolPartnershipEmailText,
  KolPartnershipEmail,
} from '@/components/emails/KolPartnershipEmail'
import type { GeneralInboxSenderKey } from '@/lib/general-inbox'
import {
  getGeneralMailboxDefinition,
  type GeneralMailboxKey,
} from '@/lib/general-inbox-mailboxes'
import { getGeneralMailPrimaryAddress } from '@/lib/general-mail'
import { GeneralMailLetterEmail } from '@/components/emails/GeneralMailLetterEmail'
import { normalizeInternetMessageId } from '@/lib/support-inbound'
import {
  buildNewsletterConfirmationText,
  NewsletterConfirmationEmail,
} from '@/components/emails/NewsletterConfirmationEmail'
import {
  markEmailEventFailed,
  markEmailEventSent,
  prepareEmailEvent,
  type EmailEventRow,
} from '@/lib/emailEvents'

const resendApiKey = process.env.RESEND_API_KEY || ''
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL || ''

const resend = resendApiKey ? new Resend(resendApiKey) : null
const defaultSenderFallback = 'YMI Story <hello@ymistory.com>'

type SendEmailParams = {
  to: string | string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  react?: React.ReactElement
  text?: string
  html?: string
  from?: string
  replyTo?: string
  headers?: Record<string, string>
  attachments?: Array<{
    content: Buffer
    contentId?: string
    filename: string
    contentType: string
  }>
  idempotencyKey?: string
}

type ManagedEmailParams = SendEmailParams & {
  prepareReact?: (event: EmailEventRow, inline: InlineCover[]) => React.ReactElement | undefined | Promise<React.ReactElement | undefined>
  emailKey: string
  idempotencyKey: string
  fromEnvName?: string
  provider?: string
  orderId?: string | null
  finalJobId?: string | null
  customerId?: string | null
  context?: Record<string, unknown>
  retryFailed?: boolean
  retryPendingAfterMs?: number
  retryWithinMs?: number
  retainContextOnRetry?: boolean
}

type SenderResolution = {
  envName: string
  rawValue: string
  normalizedValue: string
  isValid: boolean
}

function buildAbsoluteUrl(path: string): string | undefined {
  if (!siteUrl) return undefined
  const base = siteUrl.replace(/\/+$/, '')
  const suffix = path.startsWith('/') ? path : `/${path}`
  return `${base}${suffix}`
}

function normalizeSenderValue(value: string): string {
  let normalized = value.trim()
  if (
    (normalized.startsWith('"') && normalized.endsWith('"')) ||
    (normalized.startsWith("'") && normalized.endsWith("'"))
  ) {
    normalized = normalized.slice(1, -1).trim()
  }
  return normalized
}

function isValidSender(value: string): boolean {
  const email = '[^<>\\s@]+@[^<>\\s@]+\\.[^<>\\s@]+'
  return new RegExp(`^${email}$`).test(value) || new RegExp(`^.+\\s<${email}>$`).test(value)
}

function resolveSender(envName: string): SenderResolution {
  const defaultFrom = process.env.EMAIL_FROM || defaultSenderFallback
  const rawValue = process.env[envName] || defaultFrom
  const normalized = normalizeSenderValue(rawValue)

  return {
    envName,
    rawValue,
    normalizedValue: normalized,
    isValid: isValidSender(normalized),
  }
}

function resolveRequiredSender(envName: string): SenderResolution {
  const rawValue = process.env[envName]?.trim() || ''
  const normalized = normalizeSenderValue(rawValue)
  return {
    envName,
    rawValue,
    normalizedValue: normalized,
    isValid: Boolean(rawValue) && isValidSender(normalized),
  }
}

function getSender(envName: string): string {
  const sender = resolveSender(envName)
  if (!sender.isValid) {
    throw new Error(
      `[email] Invalid sender ${envName}: ${JSON.stringify(sender.rawValue)}. Expected email@example.com or Name <email@example.com>.`
    )
  }
  return sender.normalizedValue
}

export function getKolPartnershipSenderAddress(): string {
  const rawValue = process.env.EMAIL_FROM_COLLABORATION?.trim() || ''
  const normalizedValue = normalizeSenderValue(rawValue)
  if (!rawValue || !isValidSender(normalizedValue)) {
    throw new Error(
      '[email] EMAIL_FROM_COLLABORATION must be configured as email@example.com or Name <email@example.com>.'
    )
  }
  return normalizedValue
}

export class EmailNotAcceptedError extends Error {}

// Team mail never inherits customer links, recipients, CC or reply routing.
export async function sendReservedTeamEmail(params: {
  to: string; subject: string; html: string; idempotencyKey: string
}) {
  const sender = resolveRequiredSender('EMAIL_FROM_ORDERS')
  if (!sender.isValid) throw new EmailNotAcceptedError('Invalid Orders sender')
  return sendEmail({ ...params, from: sender.normalizedValue })
}

async function sendEmail({
  to,
  cc,
  bcc,
  subject,
  react,
  text,
  html,
  from,
  replyTo,
  headers,
  attachments,
  idempotencyKey,
}: SendEmailParams) {
  const resolvedFrom = from || getSender('EMAIL_FROM')

  if (!resend) {
    throw new EmailNotAcceptedError('[email] RESEND_API_KEY is missing')
  }

  if (process.env.NODE_ENV === 'development') {
    console.info('[email] sending', {
      to,
      from: resolvedFrom,
      subject,
      hasReactTemplate: Boolean(react),
    })
  }

  const response = await resend.emails.send(
    {
      from: resolvedFrom,
      to,
      ...(cc?.length ? { cc } : {}),
      ...(bcc?.length ? { bcc } : {}),
      subject,
      ...(react ? { react } : {}),
      ...(!react && html ? { html } : {}),
      ...(text ? { text } : {}),
      ...(replyTo ? { replyTo } : {}),
      ...(headers && Object.keys(headers).length ? { headers } : {}),
      ...(attachments?.length ? { attachments: attachments.map(file => file.contentId
        ? { ...file, content: file.content.toString('base64') } : file) } : {}),
    } as Parameters<typeof resend.emails.send>[0],
    idempotencyKey ? { idempotencyKey } : undefined
  )

  const responseAny = response as
    | { data?: { id?: string | null } | null; error?: { message?: string; statusCode?: number | null } | null; id?: string | null }
    | null
    | undefined

  if (!responseAny) {
    throw new Error('[email] Empty response from Resend')
  }

  const resendError = responseAny.error
  if (resendError) {
    if ([400, 401, 403, 404, 422, 429].includes(resendError.statusCode ?? 0)) {
      throw new EmailNotAcceptedError(`[email] Resend rejected: ${resendError.message || 'unknown error'}`)
    }
    throw new Error(`[email] Resend rejected: ${resendError.message || 'unknown error'}`)
  }

  const messageId = responseAny.data?.id || responseAny.id
  if (!messageId) {
    throw new Error('[email] Resend response missing message id')
  }

  if (process.env.NODE_ENV === 'development') {
    console.info('[email] sent', { to, subject, messageId })
  }

  return response
}

export async function sendClaimedUpgradeNotice(params: {
  to: string; orderId: string; itemId: string; bookTitle: string; amount: string; idempotencyKey: string
}) {
  const sender = resolveSender('EMAIL_FROM_DELIVERY')
  if (!sender.isValid) throw new EmailNotAcceptedError('Delivery mailbox is not configured')
  let recordingUrl: string
  try {
    const path = await issueOrderMaterialLink(params.orderId, [params.itemId])
    recordingUrl = buildAbsoluteUrl(path) || SITE_URL + path
  } catch {
    throw new EmailNotAcceptedError('Could not prepare the recording link')
  }
  const response = await sendEmail({
    to: params.to, from: sender.normalizedValue, idempotencyKey: params.idempotencyKey,
    subject: BOOK_UPGRADE_SUBJECT,
    react: <BookUpgradeEmail bookTitle={params.bookTitle} amount={params.amount} recordingUrl={recordingUrl} />,
  })
  const id = response.data?.id || (response as { id?: string }).id
  if (!id) throw new Error('Unable to confirm upgrade email receipt')
  return id
}

// This event was reserved by the release transaction and claimed by the dispatcher.
export async function sendClaimedPrintNotice(params: {
  standardPhysical?: boolean; to: string; firstName: string | null; bookTitle: string; orderId: string; personalNote?: string; idempotencyKey: string
}) {
  const sender = resolveSender('EMAIL_FROM_DELIVERY')
  if (!sender.isValid) throw new EmailNotAcceptedError('Delivery mailbox is not configured')
  const response = await sendEmail({
    to: params.to, from: sender.normalizedValue, idempotencyKey: params.idempotencyKey,
    subject: PRINT_RELEASED_SUBJECT,
    react: <PrintReleasedEmail standardPhysical={params.standardPhysical} personalNote={await releaseRenderNote(params.personalNote,{...params,kind:'print'})} firstName={params.firstName} bookTitle={params.bookTitle} orderId={params.orderId} />,
  })
  const id = response.data?.id || (response as { id?: string }).id
  if (!id) throw new Error('Unable to confirm print email receipt')
  return id
}

async function sendManagedEmail(params: ManagedEmailParams) {
  const sender = params.from
    ? {
        envName: params.fromEnvName ?? 'explicit',
        rawValue: params.from,
        normalizedValue: normalizeSenderValue(params.from),
        isValid: isValidSender(normalizeSenderValue(params.from)),
      }
    : resolveSender(params.fromEnvName ?? 'EMAIL_FROM')
  const resolvedFrom = sender.normalizedValue
  const context = {
    ...(params.context ?? {}),
    from: resolvedFrom,
    fromEnvName: sender.envName,
    fromRaw: sender.rawValue,
    fromIsValid: sender.isValid,
  }

  const { event, shouldSend } = await prepareEmailEvent({
    emailKey: params.emailKey,
    provider: params.provider || 'resend',
    idempotencyKey: params.idempotencyKey,
    toEmail: Array.isArray(params.to) ? params.to[0] ?? null : params.to,
    subject: params.subject,
    orderId: params.orderId ?? null,
    finalJobId: params.finalJobId ?? null,
    customerId: params.customerId ?? null,
    context,
    retryFailed: params.retryFailed,
    retryPendingAfterMs: params.retryPendingAfterMs,
    retryWithinMs: params.retryWithinMs,
    retainContextOnRetry: params.retainContextOnRetry,
  })

  if (!shouldSend || !event) {
    return { skipped: true, event, response: null }
  }

  if (!sender.isValid) {
    const message = `[email] Invalid sender ${sender.envName}: ${JSON.stringify(sender.rawValue)}. Expected email@example.com or Name <email@example.com>.`
    await markEmailEventFailed(event.email_event_id, message)
    throw new Error(message)
  }

  try {
    const inline: InlineCover[] = []
    const react = params.prepareReact ? await params.prepareReact(event, inline) : params.react
    const response = await sendEmail({ ...params, react, from: resolvedFrom,
      attachments: inline.length ? [...(params.attachments ?? []), ...inline] : params.attachments })
    const responseAny = response as
      | { data?: { id?: string | null } | null; id?: string | null }
      | null
      | undefined
    const messageId = responseAny?.data?.id || responseAny?.id || null
    const sentAt = await markEmailEventSent(event.email_event_id, messageId)
    return { skipped: false, event: { ...event, sent_at: sentAt }, response }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // A network failure or failed receipt write can follow provider acceptance.
    // Never regenerate attachments for an ambiguous delivery under the same key.
    if ((params.emailKey !== 'final_delivery' && params.emailKey !== 'logistics_update') || error instanceof EmailNotAcceptedError) {
      await markEmailEventFailed(event.email_event_id, message)
    }
    throw error
  }
}

export async function sendOtpEmail(to: string, code: string, verificationId: string) {
  return sendManagedEmail({
    emailKey: 'guest_otp',
    idempotencyKey: `guest_otp:${to}:${verificationId}`,
    to,
    fromEnvName: 'EMAIL_FROM_SECURITY',
    subject: 'Your checkout verification code',
    react: <OtpEmail code={code} />,
    text: buildOtpEmailText(code),
  })
}

export async function sendNewsletterConfirmationEmail(to: string, confirmUrl: string, tokenId: string) {
  return sendManagedEmail({
    emailKey: 'newsletter_confirmation',
    idempotencyKey: `newsletter_confirmation:${tokenId}`,
    to,
    fromEnvName: 'EMAIL_FROM',
    subject: 'Confirm your YMI Story newsletter subscription',
    react: <NewsletterConfirmationEmail confirmUrl={confirmUrl} />,
    text: buildNewsletterConfirmationText(confirmUrl),
  })
}

type SendOrderConfirmationEmailParams = {
  giftFormat?: 'digital' | 'softcover'
  to: string
  orderId: string
  displayId?: string | null
  total: number
  currency?: CheckoutCurrency
  items: ReceiptItem[]
  address?: ReceiptAddress
  customerId?: string | null
}

export async function sendOrderConfirmationEmail(params: SendOrderConfirmationEmailParams) {
  return sendManagedEmail({
    emailKey: 'order_confirmation',
    idempotencyKey: `order_confirmation:${params.orderId}`,
    to: params.to,
    fromEnvName: 'EMAIL_FROM_ORDERS',
    subject: ORDER_CONFIRMATION_SUBJECT,
    orderId: params.orderId,
    customerId: params.customerId ?? null,
    context: {
      displayId: params.displayId ?? null,
      currency: normalizeCheckoutCurrency(params.currency),
      itemCount: params.items.length,
      hasCoverImage: params.items.some(item => Boolean(item.coverImageUrl)),
    },
    prepareReact:async(_event, inline)=>{
      const materialState=params.giftFormat ? {items:[]} : await loadTrustedOrderMaterials(params.orderId)
      const actionableItems=materialState.items.filter(hasBookMaterialFields)
      const materialPath=actionableItems.length?await issueOrderMaterialLink(params.orderId,actionableItems.map(item=>item.cart_item_id)):null
      // Resolve only after send idempotency succeeds. No raw token in event context.
      const materialNotice=materialPath?{names:distinctMaterialNames(actionableItems.filter(item=>item.edition!=='original')),
        voiceOnly:actionableItems.every(item=>item.edition==='original'),
        pendingVoice:materialState.items.filter(item=>item.package_type==='supreme' && !item.voice_ready).length,
        url:buildAbsoluteUrl(materialPath) ?? materialPath}:undefined
      const items = params.giftFormat ? params.items : await withInlineCovers(params.items, inline)
      return (
      <OrderReceiptEmail
        orderId={params.orderId}
        displayId={params.displayId}
        total={params.total}
        currency={normalizeCheckoutCurrency(params.currency)}
        items={items}
        address={params.address}
        trackUrl={buildAbsoluteUrl(`/orders/${params.orderId}`)}
        pdfOnly={params.giftFormat ? params.giftFormat === 'digital' : materialState.items.every(item => item.package_type === 'digital')}
        materialNotice={materialNotice}
      />
      )
    },
  })
}

export const FINAL_PDF_DELIVERY_LINK_TTL_SECONDS = 72 * 60 * 60

type SendOrderDeliveryEmailParams = {
  upgradeOffer?: import('./book-upgrade-offer').UpgradeOffer | null
  itemId?: string
  to: string
  firstName?: string | null
  standardPhysical: boolean
  bookFormat: ReturnType<typeof purchasedLineEdition>
  orderId: string
  displayId?: string | null
  finalJobId?: string | null
  downloadUrl: string
  songDownloadUrl?: string
  proofRevision?: number
  deliveryNote?: string
  previewImageUrl?: string
  inlineCover?: InlineCover
  orderUrl?: string
  retryFailed?: boolean
}

export async function sendOrderDeliveryEmail(params: SendOrderDeliveryEmailParams) {
  const orderPath = `/orders/${params.orderId}`
  const orderUrl = params.orderUrl || buildAbsoluteUrl(orderPath) || SITE_URL + orderPath
  const edition = params.bookFormat
  const launch = Date.parse(process.env.BOOK_UPGRADE_LAUNCH_AT ?? '')
  const useUpgradeFlow = Number.isFinite(launch) && launch <= Date.now()
  let voiceUpgradeUrl: string | undefined
  if (edition === 'basic' && !params.songDownloadUrl) {
    if (!useUpgradeFlow) {
      voiceUpgradeUrl = 'https://buy.stripe.com/3cI00b0Pw3RCcOm55u0co02'
    } else if (params.upgradeOffer && params.itemId && params.finalJobId && params.proofRevision) {
      const { upgradeLink } = await import('@/lib/book-upgrade-link')
      voiceUpgradeUrl = upgradeLink({
        orderId: params.orderId, itemId: params.itemId, source: params.finalJobId, revision: params.proofRevision,
      })
    }
  }
  const materialsPath = orderPath + '/materials'
  const voiceMaterialsUrl = edition === 'supreme' ? buildAbsoluteUrl(materialsPath) || SITE_URL + materialsPath : undefined

  return sendManagedEmail({
    emailKey: 'final_delivery',
    attachments: params.inlineCover ? [params.inlineCover] : undefined,
    idempotencyKey: `final_delivery:${params.finalJobId || params.orderId}` + ((params.proofRevision ?? 1) > 1 ? `:rev:${params.proofRevision}` : ''),
    to: params.to,
    fromEnvName: 'EMAIL_FROM_DELIVERY',
    subject: pdfDeliverySubject(edition === 'basic' || edition === 'supreme' || Boolean(params.songDownloadUrl && edition !== 'digital'), params.displayId || params.orderId),
    orderId: params.orderId,
    finalJobId: params.finalJobId ?? null,
    retryFailed: params.retryFailed,
    context: {
      displayId: params.displayId ?? null,
      orderUrl,
      proofRevision: params.proofRevision ?? 1,
      deliveryNote: params.deliveryNote ?? '',
      hasPreviewImage: Boolean(params.inlineCover || params.previewImageUrl),
    },
    react: (
      <DeliveryEmail
        pdfOnly={edition === 'digital'}
        songDownloadUrl={params.songDownloadUrl}
        standardPhysical={params.standardPhysical}
        orderId={params.orderId}
        displayId={params.displayId}
        orderUrl={orderUrl}
        personalNote={await releaseRenderNote(params.deliveryNote,{...params,edition,gift: Boolean(params.songDownloadUrl),kind:'pdf'})}
        downloadUrl={buildPdfDeliveryLink(orderUrl, params.orderId, params.downloadUrl, params.to)}
        coverImageUrl={params.inlineCover ? 'cid:' + params.inlineCover.contentId : params.previewImageUrl}
        firstName={params.firstName}
        voiceMaterialsUrl={voiceMaterialsUrl}
        privacyUrl={voiceMaterialsUrl ? buildAbsoluteUrl('/privacy') || SITE_URL + '/privacy' : undefined}
        upgradeOffer={params.upgradeOffer}
        voiceUpgradeUrl={voiceUpgradeUrl}
      />
    ),
  })
}

type SendUnpaidReminderEmailParams = {
  to: string
  firstName?: string | null
  orderId: string
  displayId?: string | null
  resumeUrl?: string
  items?: { name: string; quantity: number; childName?: string; coverImageUrl?: string }[]
  customerId?: string | null
  stage: ReminderStage
}

export const UNPAID_REMINDER_RETRY_WINDOW_MS = 20 * 60 * 60 * 1000

export async function sendUnpaidReminderEmail(params: SendUnpaidReminderEmailParams) {
  const resumeUrl = params.resumeUrl || buildAbsoluteUrl(`/checkout?orderId=${params.orderId}`) || ''
  const items = params.items || []
  const reminderCopy = buildAbandonmentEmailCopy(params.stage, items, params.firstName)

  return sendManagedEmail({
    emailKey: 'unpaid_reminder',
    idempotencyKey: `unpaid_reminder:${params.orderId}:stage:${params.stage}`,
    retryFailed: true,
    retryPendingAfterMs: 60_000,
    retryWithinMs: UNPAID_REMINDER_RETRY_WINDOW_MS,
    to: params.to,
    fromEnvName: 'EMAIL_FROM_SUPPORT',
    subject: reminderCopy.subject,
    orderId: params.orderId,
    customerId: params.customerId ?? null,
    context: {
      displayId: params.displayId ?? null,
      reminderStage: params.stage,
      itemCount: params.items?.length ?? 0,
    },
    react: (
      <AbandonmentEmail
        stage={params.stage}
        firstName={params.firstName}
        resumeUrl={resumeUrl}
        items={items}
      />
    ),
  })
}

export async function sendCartReminderEmail(params: ({ customerId: string; guestContactId?: never } | { guestContactId: string; customerId?: never }) & {
  to: string
  week: string
  cartUrl: string
  unsubscribeUrl: string
}) {
  const email = params.to.trim().toLowerCase()
  const mailbox = createHash('sha256').update(email).digest('hex')
  return sendManagedEmail({
    emailKey: 'cart_reminder',
    idempotencyKey: `cart_reminder:${params.week}:mailbox-${mailbox}`,
    to: email,
    customerId: params.customerId,
    fromEnvName: 'EMAIL_FROM_SUPPORT',
    subject: CART_REMINDER_SUBJECT,
    headers: {
      'List-Unsubscribe': `<${params.unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    react: <CartReminderEmail cartUrl={params.cartUrl} unsubscribeUrl={params.unsubscribeUrl} />,
    text: buildCartReminderText(params.cartUrl, params.unsubscribeUrl),
  })
}

type SendLogisticsUpdateEmailParams = {
  to: string
  orderId: string
  logisticsEventId: string
  status: string
  statusLabel: string
  displayId?: string | null
  trackingCarrier?: string | null
  trackingNumber?: string | null
  trackingUrl?: string | null
  note?: string | null
  isTrackingUpdate?: boolean
  orderUrl?: string
  customerId?: string | null
  books: EmailBook[]
}

export async function sendLogisticsUpdateEmail(params: SendLogisticsUpdateEmailParams) {
  const orderUrl = params.orderUrl || buildAbsoluteUrl(`/orders/${params.orderId}`) || ''
  const subject = logisticsSubject(params.status, Boolean(params.isTrackingUpdate), params.displayId || params.orderId)

  return sendManagedEmail({
    emailKey: 'logistics_update',
    idempotencyKey: `logistics_update:${params.orderId}:${params.logisticsEventId}`,
    retryFailed: true,
    to: params.to,
    fromEnvName: 'EMAIL_FROM_DELIVERY',
    subject,
    orderId: params.orderId,
    customerId: params.customerId ?? null,
    context: {
      displayId: params.displayId ?? null,
      logisticsEventId: params.logisticsEventId,
      orderStatus: params.status,
      statusLabel: params.statusLabel,
      trackingCarrier: params.trackingCarrier ?? null,
      hasTrackingNumber: Boolean(params.trackingNumber),
      hasTrackingUrl: Boolean(params.trackingUrl),
      isTrackingUpdate: Boolean(params.isTrackingUpdate),
      hasCoverImage: params.books.some(book => Boolean(book.coverImageUrl)),
    },
    prepareReact: async (_event, inline) => (
      <LogisticsUpdateEmail
        orderId={params.orderId}
        displayId={params.displayId}
        status={params.status}
        statusLabel={params.statusLabel}
        trackingCarrier={params.trackingCarrier}
        trackingNumber={params.trackingNumber}
        trackingUrl={params.trackingUrl}
        note={params.note}
        isTrackingUpdate={params.isTrackingUpdate}
        orderUrl={orderUrl}
        books={await withInlineCovers(params.books, inline)}
      />
    ),
  })
}

async function withInlineCovers<T extends EmailBook>(books: T[], inline: InlineCover[]) {
  if (!books.some(book => book.previewCover && book.coverImageUrl)) return books
  try {
    const { prepareBookCovers } = await import('@/lib/email-cover')
    const prepared = await prepareBookCovers(books)
    inline.push(...prepared.attachments)
    return prepared.books
  } catch {
    return books
  }
}

type SendSupportReplyEmailParams = {
  to: string
  customerId: string | null
  customerName?: string | null
  ticketId: string
  ticketCode: string
  messageId: string
  replyBody: string
  replyTo: string
  subject: string
  originalQuestion?: string | null
  inReplyTo?: string | null
  references?: string | null
}

export async function sendSupportReplyEmail(params: SendSupportReplyEmailParams) {
  const headers: Record<string, string> = {}
  if (params.inReplyTo) headers['In-Reply-To'] = params.inReplyTo
  if (params.references) headers.References = params.references

  const emailResult = await sendManagedEmail({
    emailKey: 'support_reply',
    idempotencyKey: `support_reply:${params.messageId}`,
    to: params.to,
    fromEnvName: 'EMAIL_FROM_SUPPORT',
    replyTo: params.replyTo,
    headers,
    subject: params.subject,
    customerId: params.customerId,
    context: {
      ticketId: params.ticketId,
      ticketCode: params.ticketCode,
      supportMessageId: params.messageId,
      replyToDomain: params.replyTo.split('@').pop() || null,
    },
    retryFailed: true,
    retryPendingAfterMs: 2 * 60 * 1000,
    react: (
      <SupportReplyEmail
        customerName={params.customerName}
        replyBody={params.replyBody}
        ticketCode={params.ticketCode}
        originalQuestion={params.originalQuestion}
      />
    ),
    text: buildSupportReplyEmailText({
      customerName: params.customerName,
      replyBody: params.replyBody,
      ticketCode: params.ticketCode,
      originalQuestion: params.originalQuestion,
    }),
  })

  const response = emailResult.response as
    | { data?: { id?: string | null } | null; id?: string | null }
    | null
    | undefined

  if (emailResult.skipped && emailResult.event?.status !== 'sent') {
    throw new Error('Support email is still pending and cannot be reconciled yet')
  }

  return {
    skipped: emailResult.skipped,
    emailEventId: emailResult.event?.email_event_id ?? null,
    providerMessageId: response?.data?.id || response?.id || emailResult.event?.resend_message_id || null,
  }
}

type SendKolPartnershipEmailParams = {
  to: string
  customerId: string | null
  recipientName?: string | null
  leadId: string
  leadCode: string
  messageId: string
  messageBody: string
  replyTo: string
  subject: string
  inReplyTo?: string | null
  references?: string | null
}

export async function sendKolPartnershipEmail(params: SendKolPartnershipEmailParams) {
  const headers: Record<string, string> = {}
  if (params.inReplyTo) headers['In-Reply-To'] = params.inReplyTo
  if (params.references) headers.References = params.references

  const emailResult = await sendManagedEmail({
    emailKey: 'kol_partnership_reply',
    idempotencyKey: `kol_partnership_reply:${params.messageId}`,
    to: params.to,
    from: getKolPartnershipSenderAddress(),
    fromEnvName: 'EMAIL_FROM_COLLABORATION',
    replyTo: params.replyTo,
    headers,
    subject: params.subject,
    customerId: params.customerId,
    context: {
      kolLeadId: params.leadId,
      kolLeadCode: params.leadCode,
      kolMessageId: params.messageId,
      replyToDomain: params.replyTo.split('@').pop() || null,
    },
    retryFailed: true,
    retryPendingAfterMs: 2 * 60 * 1000,
    react: (
      <KolPartnershipEmail
        recipientName={params.recipientName}
        messageBody={params.messageBody}
        leadCode={params.leadCode}
      />
    ),
    text: buildKolPartnershipEmailText({
      recipientName: params.recipientName,
      messageBody: params.messageBody,
      leadCode: params.leadCode,
    }),
  })

  const response = emailResult.response as
    | { data?: { id?: string | null } | null; id?: string | null }
    | null
    | undefined

  if (emailResult.skipped && emailResult.event?.status !== 'sent') {
    throw new Error('Partnership email is still pending and cannot be reconciled yet')
  }

  return {
    skipped: emailResult.skipped,
    emailEventId: emailResult.event?.email_event_id ?? null,
    providerMessageId:
      response?.data?.id || response?.id || emailResult.event?.resend_message_id || null,
  }
}

function getGeneralInboxSenderEnvName(senderKey: GeneralInboxSenderKey) {
  const mailbox = getGeneralMailboxDefinition(senderKey)
  if (!mailbox) throw new Error(`General Inbox mailbox is not configured: ${senderKey}`)
  return mailbox.senderEnvName
}

export function getGeneralInboxSenderAddress(senderKey: GeneralInboxSenderKey): string {
  const envName = getGeneralInboxSenderEnvName(senderKey)
  const sender = resolveRequiredSender(envName)
  if (!sender.isValid) {
    throw new Error(
      `[email] ${envName} must be configured as email@example.com or Name <email@example.com>.`
    )
  }
  return sender.normalizedValue
}

async function retrieveResendMessageMetadata(providerMessageId: string) {
  if (!resend) return { internetMessageId: null, providerLastEvent: null }
  try {
    const retrieved = await resend.emails.get(providerMessageId)
    if (retrieved.error || !retrieved.data) {
      return { internetMessageId: null, providerLastEvent: null }
    }
    return {
      internetMessageId: normalizeInternetMessageId(retrieved.data.message_id),
      providerLastEvent: retrieved.data.last_event,
    }
  } catch (error) {
    console.warn('[email] Resend message metadata lookup failed', {
      providerMessageId,
      error: error instanceof Error ? error.message : String(error),
    })
    return { internetMessageId: null, providerLastEvent: null }
  }
}

const GENERAL_MAIL_STATIONERY = 'stationery-v1'

type SendGeneralMailboxMessageParams = {
  messageId: string
  mailboxKey: GeneralMailboxKey
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  bodyText: string
  bodyHtml: string
  bodyDocument?: Record<string, unknown> | null
  attachments: Array<{
    content: Buffer
    filename: string
    contentType: string
  }>
  inReplyTo?: string | null
  references?: string | null
}

export async function sendGeneralMailboxMessage(params: SendGeneralMailboxMessageParams) {
  const headers: Record<string, string> = {}
  if (params.inReplyTo) headers['In-Reply-To'] = params.inReplyTo
  if (params.references) headers.References = params.references
  const from = getGeneralInboxSenderAddress(params.mailboxKey)
  const replyTo = getGeneralMailPrimaryAddress(params.mailboxKey)

  const emailResult = await sendManagedEmail({
    emailKey: 'general_mail_message',
    idempotencyKey: `general_mail_message:${params.messageId}`,
    to: params.to,
    cc: params.cc,
    bcc: params.bcc,
    from,
    fromEnvName: getGeneralInboxSenderEnvName(params.mailboxKey),
    replyTo,
    headers,
    subject: params.subject,
    text: params.bodyText,
    html: params.bodyHtml,
    // Earlier attempts retain their original HTML under the same provider key.
    prepareReact: (event) => event.context?.generalMailLayout === GENERAL_MAIL_STATIONERY
      ? <GeneralMailLetterEmail bodyDocument={params.bodyDocument ?? undefined} bodyText={params.bodyText} />
      : undefined,
    attachments: params.attachments,
    context: {
      generalMailMessageId: params.messageId,
      generalMailLayout: GENERAL_MAIL_STATIONERY,
      mailboxKey: params.mailboxKey,
      toCount: params.to.length,
      ccCount: params.cc.length,
      bccCount: params.bcc.length,
      attachmentCount: params.attachments.length,
    },
    retryFailed: true,
    retryPendingAfterMs: 2 * 60 * 1000,
    retainContextOnRetry: true,
  })

  if (emailResult.skipped && emailResult.event?.status !== 'sent') {
    throw new Error('General mail is still pending and cannot be reconciled yet')
  }
  const response = emailResult.response as
    | { data?: { id?: string | null } | null; id?: string | null }
    | null
    | undefined
  const providerMessageId =
    response?.data?.id || response?.id || emailResult.event?.resend_message_id || null
  if (!providerMessageId) throw new Error('General mail provider id is unavailable')

  const metadata = await retrieveResendMessageMetadata(providerMessageId)

  return {
    skipped: emailResult.skipped,
    emailEventId: emailResult.event?.email_event_id ?? null,
    providerMessageId,
    internetMessageId: metadata.internetMessageId,
    providerLastEvent: metadata.providerLastEvent,
  }
}
