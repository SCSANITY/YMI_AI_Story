export const EMAIL_EVENT_STATUS_OPTIONS = [
  'all',
  'pending',
  'sent',
  'failed',
] as const

export const EMAIL_EVENT_PROVIDER_OPTIONS = [
  'all',
  'resend',
  'stripe',
  'supabase_auth',
] as const

export const EMAIL_EVENT_KEY_OPTIONS = [
  'all',
  'guest_otp',
  'newsletter_confirmation',
  'order_confirmation',
  'team_new_order',
  'team_voice_upgrade',
  'final_delivery',
  'book_upgrade_confirmed',
  'print_released',
  'logistics_update',
  'unpaid_reminder',
  'cart_reminder',
  'support_reply',
  'kol_partnership_reply',
  'general_mail_message',
  'stripe_receipt',
  'supabase_auth_email',
] as const

export type EmailEventStatus = (typeof EMAIL_EVENT_STATUS_OPTIONS)[number]
export type EmailEventProvider = (typeof EMAIL_EVENT_PROVIDER_OPTIONS)[number]
export type EmailEventKey = (typeof EMAIL_EVENT_KEY_OPTIONS)[number]

export type EmailEventFilters = {
  status: EmailEventStatus
  provider: EmailEventProvider
  emailKey: EmailEventKey
}

export type EmailEventRow = {
  email_event_id: string
  email_key: string
  provider: string
  status: string
  to_email: string | null
  subject: string | null
  order_id: string | null
  final_job_id: string | null
  error_message: string | null
  created_at: string
  sent_at: string | null
  failed_at: string | null
  observed_at: string | null
  provider_delivery_status: string | null
  provider_event_type: string | null
  provider_event_at: string | null
}

export type ResendOperationsSummary = {
  dailySent: number
  dailyReceived: number
  monthlySent: number
  monthlyReceived: number
  inboundFailed: number
  inboundStranded: number
  webhookFailed: number
  webhookPendingMatch: number
  webhookStaleProcessing: number
  providerDeliveryFailures: number
  optionalTrackingEvents: number
}

function normalizeOption<T extends readonly string[]>(
  value: unknown,
  options: T
): T[number] {
  const normalized = typeof value === 'string' ? value : ''
  return (options.includes(normalized) ? normalized : 'all') as T[number]
}

export function normalizeEmailEventFilters(values: {
  status?: unknown
  provider?: unknown
  emailKey?: unknown
}): EmailEventFilters {
  return {
    status: normalizeOption(values.status, EMAIL_EVENT_STATUS_OPTIONS),
    provider: normalizeOption(values.provider, EMAIL_EVENT_PROVIDER_OPTIONS),
    emailKey: normalizeOption(values.emailKey, EMAIL_EVENT_KEY_OPTIONS),
  }
}

export function areEmailEventFiltersEqual(
  left: EmailEventFilters,
  right: EmailEventFilters
) {
  return (
    left.status === right.status &&
    left.provider === right.provider &&
    left.emailKey === right.emailKey
  )
}
