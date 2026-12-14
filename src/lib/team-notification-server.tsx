import 'server-only'
import * as React from 'react'
import { createHash } from 'node:crypto'
import type Stripe from 'stripe'
import { render } from '@react-email/render'
import { TeamNotificationEmail } from '@/components/emails/TeamNotificationEmail'
import { supabaseAdmin as db } from './supabaseAdmin'
import { EmailNotAcceptedError, sendReservedTeamEmail } from './email'
import { prepareEmailEvent, markEmailEventFailed, markEmailEventSent } from './emailEvents'
import { teamSubject } from './team-notification'
import { loadTeamOrder } from './team-notification-order'
import type { TeamTrigger } from './team-notification-schedule'

const recoveryWindow = 48 * 3600_000
const batchSize = 50

function configuration() {
  if (process.env.VERCEL_ENV !== 'production') return null
  const raw = process.env.TEAM_ORDER_NOTIFICATION_EMAILS?.trim()
  if (!raw) return null
  const recipients = [...new Set(raw.split(',').map((s) => s.trim().toLowerCase()))]
  const start = process.env.TEAM_ORDER_NOTIFICATION_START_AT ?? ''
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(start) ||
    !Number.isFinite(Date.parse(start)) ||
    recipients.some((to) => !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(to))
  ) {
    throw new Error('Invalid team notification configuration')
  }
  return { recipients, since: Math.max(Date.parse(start), Date.now() - recoveryWindow) }
}

export async function deliverTeamNotification(trigger: TeamTrigger, session?: Stripe.Checkout.Session) {
  const config = configuration()
  if (!config || session?.livemode === false) return
  const emailKey = trigger.kind === 'order' ? 'team_new_order' : 'team_voice_upgrade'
  const targets = config.recipients.map((to) => ({
    to,
    key: [emailKey, trigger.id, createHash('sha256').update(to).digest('hex')].join(':'),
  }))
  // Skip expensive reads on replays. The unique reservation below is the concurrency boundary.
  const seen = await db
    .from('email_events')
    .select('idempotency_key,status')
    .in(
      'idempotency_key',
      targets.map((t) => t.key),
    )
  if (seen.error) throw new Error('Unable to check team notification history')
  const todo = targets.filter((t) => {
    const event = seen.data?.find((row) => row.idempotency_key === t.key)
    return !event || (!session && event.status === 'failed')
  })
  if (!todo.length) return
  const order = await loadTeamOrder(trigger, config.since, session)
  if (!order) return
  const subject = teamSubject(order.message)
  const html = await render(<TeamNotificationEmail message={order.message} />)
  const deliveries = await Promise.allSettled(
    todo.map(async ({ to, key }) => {
      const claim = await prepareEmailEvent({
        emailKey,
        provider: 'resend',
        idempotencyKey: key,
        toEmail: to,
        subject,
        orderId: order.orderId,
        context: { audience: 'team', ...(trigger.kind === 'upgrade' ? { upgradeId: trigger.id } : {}) },
        retryFailed: !session,
        retryWithinMs: recoveryWindow,
      })
      if (!claim.shouldSend || !claim.event) return
      const id = claim.event.email_event_id
      try {
        const result = await sendReservedTeamEmail({ to, subject, html, idempotencyKey: key })
        const messageId = result.data?.id || (result as { id?: string }).id
        if (!messageId) throw new Error('Unknown delivery outcome')
        await markEmailEventSent(id, messageId)
      } catch (error) {
        // A timeout or lost success write may have delivered. Leave pending for receipt reconciliation.
        if (error instanceof EmailNotAcceptedError)
          await markEmailEventFailed(id, 'Team mail was not accepted')
        throw error
      }
    }),
  )
  if (deliveries.some((d) => d.status === 'rejected')) throw new Error('Team delivery incomplete')
}

export async function recoverTeamNotifications() {
  const config = configuration()
  if (!config) return { checked: 0, failed: 0 }
  const since = new Date(config.since).toISOString()
  const [orders, upgrades] = await Promise.all([
    db
      .from('payments')
      .select('order_id')
      .eq('provider', 'stripe')
      .eq('status', 'succeeded')
      .gt('amount', 0)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(batchSize + 1),
    db
      .from('book_upgrades')
      .select('upgrade_id')
      .gte('paid_at', since)
      .eq('target_package', 'supreme')
      .order('paid_at', { ascending: false })
      .limit(batchSize + 1),
  ])
  if (orders.error || upgrades.error) throw new Error('Unable to reconcile recent payments')
  const events: TeamTrigger[] = [
    ...(orders.data ?? []).slice(0, batchSize).map((r) => ({ kind: 'order' as const, id: r.order_id })),
    ...(upgrades.data ?? []).slice(0, batchSize).map((r) => ({ kind: 'upgrade' as const, id: r.upgrade_id })),
  ]
  let failed = 0
  for (let i = 0; i < events.length; i += 4) {
    const results = await Promise.allSettled(
      events.slice(i, i + 4).map((event) => deliverTeamNotification(event)),
    )
    failed += results.filter((result) => result.status === 'rejected').length
  }
  return {
    checked: events.length,
    failed,
    truncated: orders.data.length > batchSize || upgrades.data.length > batchSize,
  }
}
