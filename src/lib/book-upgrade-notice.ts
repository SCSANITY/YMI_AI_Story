import 'server-only'
import { BOOK_UPGRADE_SUBJECT } from '@/components/emails/BookUpgradeEmail'
import { EmailNotAcceptedError, sendClaimedUpgradeNotice } from '@/lib/email'
import { markEmailEventFailed, markEmailEventSent } from '@/lib/emailEvents'
import { fromMinorUnit, normalizeCheckoutCurrency } from '@/lib/locale-pricing'
import { loadOrderMaterials } from '@/lib/order-materials-server'
import { resolveFinalJobDisplayTitle, standardStoryTitle } from '@/lib/personalized-book-title'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

// Settlement owns the event. Only a confirmed rejection permits another attempt.
export async function dispatchUpgradeNotice(upgradeId: string) {
  const key = 'book_upgrade_confirmed:' + upgradeId
  const { data: event, error } = await supabaseAdmin.from('email_events')
    .select('email_event_id,status,order_id,customer_id,final_job_id,to_email,context,updated_at')
    .eq('email_key', 'book_upgrade_confirmed').eq('idempotency_key', key).maybeSingle()
  if (error || !event) throw new Error('Missing upgrade notification')
  if (event.status === 'sent') return 'sent'
  const dispatch = event.context?.dispatch
  if (!(event.status === 'pending' && dispatch === 'queued') &&
      !(event.status === 'failed' && dispatch === 'attempted')) return 'awaiting_confirmation'
  const itemId = event.context?.cartItemId
  if (!itemId || event.context?.upgradeId !== upgradeId || !event.customer_id || !event.to_email) {
    throw new Error('Invalid upgrade notification')
  }
  const [receipt, order, final, materials] = await Promise.all([
    supabaseAdmin.from('book_upgrades').select('amount_minor,currency,paid_at')
      .eq('upgrade_id', upgradeId).eq('cart_item_id', itemId).eq('target_package', 'supreme').maybeSingle(),
    supabaseAdmin.from('orders').select('email').eq('order_id', event.order_id)
      .eq('customer_id', event.customer_id).maybeSingle(),
    supabaseAdmin.from('final_jobs').select('creation_id,template_id,creations:creations(customize_snapshot,templates:templates(name))')
      .eq('upgrade_id', upgradeId).eq('final_job_id', event.final_job_id)
      .eq('order_id', event.order_id).eq('cart_item_id', itemId).maybeSingle(),
    loadOrderMaterials(event.order_id, { customerId: event.customer_id, tokenHash: null }),
  ])
  const book = materials.items.find(item => item.cart_item_id === itemId)
  if (receipt.error || !receipt.data?.paid_at || order.error || order.data?.email !== event.to_email ||
      final.error || !final.data || !book?.can_submit_voice || book.package_type !== 'supreme' ||
      book.creation_id !== final.data.creation_id) throw new Error('Could not verify the upgraded book')
  const currency = normalizeCheckoutCurrency(receipt.data.currency)
  const minor = receipt.data.amount_minor
  if (currency !== receipt.data.currency || !Number.isSafeInteger(minor) || minor <= 0) {
    throw new Error('Invalid upgrade amount')
  }
  const amount = new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'code' })
    .format(fromMinorUnit(minor, currency))
  const bookTitle = book.edition === 'original'
    ? standardStoryTitle(final.data.creations) : resolveFinalJobDisplayTitle(final.data)
  if (!bookTitle) throw new Error('Missing upgrade story title')
  const { data: claim, error: claimError } = await supabaseAdmin.from('email_events')
    .update({ status: 'pending', subject: BOOK_UPGRADE_SUBJECT, error_message: null, failed_at: null,
      updated_at: new Date().toISOString(), context: { ...event.context, dispatch: 'attempted' } })
    .eq('email_event_id', event.email_event_id).eq('updated_at', event.updated_at)
    .eq('status', event.status).eq('context->>dispatch', dispatch).select('email_event_id').maybeSingle()
  if (claimError) throw new Error('Could not reserve upgrade notification')
  if (!claim) return 'awaiting_confirmation'
  let messageId: string
  try {
    messageId = await sendClaimedUpgradeNotice({
      to: event.to_email, orderId: event.order_id, itemId, bookTitle, amount, idempotencyKey: key,
    })
  } catch (error) {
    if (!(error instanceof EmailNotAcceptedError)) return 'awaiting_confirmation'
    await markEmailEventFailed(event.email_event_id, 'Upgrade confirmation was not sent')
    return 'failed'
  }
  await markEmailEventSent(event.email_event_id, messageId)
  return 'sent'
}
