import { after } from 'next/server'
import type Stripe from 'stripe'

export type TeamTrigger = { kind: 'order' | 'upgrade'; id: string }

// Both checkout paths can win. The send reservation, not the HTTP response, elects a single sender.
export function scheduleTeamNotification(event: TeamTrigger, session: Stripe.Checkout.Session) {
  if (
    !session.livemode ||
    process.env.VERCEL_ENV !== 'production' ||
    !process.env.TEAM_ORDER_NOTIFICATION_EMAILS
  )
    return
  try {
    after(async () => {
      try {
        const { deliverTeamNotification } = await import('./team-notification-server')
        await deliverTeamNotification(event, session)
      } catch {
        console.error('[team-notification] delivery needs reconciliation', event.kind)
      }
    })
  } catch {
    console.error('[team-notification] scheduling failed', event.kind)
  }
}
