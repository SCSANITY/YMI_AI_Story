import { loadTrustedOrderMaterials } from '@/lib/order-materials-server'
import { NextResponse } from 'next/server'
import { noStoreJson } from '@/lib/http-response'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { loadOrderDiscountSlots, releaseOrderDiscount } from '@/lib/discounts'
import {
  checkoutOwnerErrorResponse,
  getRequestAnonSessionId,
  parseOrderReference,
  requireCheckoutOrderReadAccess,
  resolveCheckoutOwner,
} from '@/lib/checkout-owner'
import {
  CustomerOrderReadError,
  loadCustomerOrders,
} from '@/lib/customer-orders-server'
import { getStripeServer, isStripeEnabled } from '@/lib/stripe'

export async function GET(
  request: Request,
  context: { params: Promise<{ orderId: string }> }
) {
  const { orderId: rawOrderId } = await context.params
  if (!rawOrderId) {
    return NextResponse.json({ error: 'Missing orderId' }, { status: 400 })
  }

  let orderReference
  try {
    orderReference = parseOrderReference(rawOrderId)
  } catch (error) {
    const response = checkoutOwnerErrorResponse(error)
    if (response) return response
    throw error
  }

  const url = new URL(request.url)
  const sessionId = url.searchParams.get('session_id') || url.searchParams.get('sessionId')
  if (sessionId) {
    if (!isStripeEnabled()) {
      return NextResponse.json({ error: 'Stripe is not configured' }, { status: 400 })
    }
    const stripe = getStripeServer()
    const session = await stripe.checkout.sessions.retrieve(sessionId)
    const sessionOrderId = String(session.metadata?.order_id || session.client_reference_id || '').trim()
    if (!sessionOrderId || sessionOrderId !== rawOrderId) {
      return NextResponse.json({ error: 'Order mismatch for this session' }, { status: 403 })
    }
  } else {
    try {
      const owner = await resolveCheckoutOwner(request, {
        allowAnon: true,
        createAnonIfMissing: false,
        optional: true,
      })
      if (!owner) {
        return NextResponse.json(
          { error: 'Order access requires the current session' },
          { status: 401 }
        )
      }
      await requireCheckoutOrderReadAccess(rawOrderId, owner, {
        fallbackAnonSessionId: getRequestAnonSessionId(request),
      })
    } catch (error) {
      const response = checkoutOwnerErrorResponse(error)
      if (response) return response
      throw error
    }
  }

  try {
    const { orders } = await loadCustomerOrders({ reference: orderReference })
    const order = orders[0] ?? null
    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    }
    const materials = !order.gift_checkout && ['paid','production'].includes(String(order.order_status))
      ? await loadTrustedOrderMaterials(order.order_id) : null
    const checkoutDiscounts = order.order_status === 'unpaid' ? {
      productDiscountInstrumentId: order.applied_product_discount_instrument_id,
      shippingDiscountInstrumentId: order.applied_shipping_discount_instrument_id,
      productDiscountAmountUsd: order.discount_amount_usd,
      shippingDiscountAmountUsd: order.shipping_discount_amount_usd,
      ...await loadOrderDiscountSlots(order.applied_product_discount_instrument_id, order.applied_shipping_discount_instrument_id),
    } : null
    const upgrades = materials && process.env.BOOK_UPGRADE_LAUNCH_AT
      ? await (await import('@/lib/book-upgrade-review')).orderUpgradeEntries(order)
      : {}
    return noStoreJson({ order:{...order,upgrades,materials,...(order.gift_checkout ? {hasBookMaterials:false} : {}),checkout_discounts:checkoutDiscounts} })
  } catch (error) {
    if (error instanceof CustomerOrderReadError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    throw error
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ orderId: string }> }
) {
  const { orderId: rawOrderId } = await context.params
  if (!rawOrderId) {
    return NextResponse.json({ error: 'Missing orderId' }, { status: 400 })
  }
  let orderReference
  try {
    orderReference = parseOrderReference(rawOrderId)
  } catch (error) {
    const response = checkoutOwnerErrorResponse(error)
    if (response) return response
    throw error
  }

  let owner
  try {
    owner = (await resolveCheckoutOwner(request, {
      allowAnon: true,
      createAnonIfMissing: false,
    }))!
  } catch (error) {
    const response = checkoutOwnerErrorResponse(error)
    if (response) return response
    throw error
  }

  const { data: order, error: orderError } = await supabaseAdmin
    .from('orders')
    .select('order_id, display_id, order_status, payment_id, customer_id, checkout_session_id, book_song_purchases(order_id)')
    .eq(orderReference.column, orderReference.value)
    .maybeSingle()

  if (orderError || !order?.order_id) {
    return NextResponse.json({ error: 'Order not found' }, { status: 404 })
  }

  const receipt = order.book_song_purchases
  const isGift = Array.isArray(receipt) ? receipt.length === 1 : Boolean(receipt)
  if ((order.order_status !== 'unpaid' && !(isGift && order.order_status === 'cancelled')) || order.payment_id) {
    return NextResponse.json({ error: 'Only unpaid orders can be deleted' }, { status: 409 })
  }

  const { data: cartItems, error: cartItemsError } = await supabaseAdmin
    .from('cart_items')
    .select('cart_item_id, owner_type, anon_session_id, customer_id, status, order_id')
    .eq('order_id', order.order_id)

  if (cartItemsError) {
    return NextResponse.json({ error: 'Failed to load order items' }, { status: 500 })
  }

  const linkedItems = cartItems ?? []
  if (!linkedItems.length) {
    return NextResponse.json({ error: 'No ordered items found for this order' }, { status: 409 })
  }

  const isOwnedByCustomer = owner.ownerType === 'customer'
    ? order.customer_id === owner.customerId &&
      linkedItems.every(
        (item) =>
          item.owner_type === 'customer' &&
          item.customer_id === owner.customerId &&
          item.status === 'ordered'
      )
    : false

  const isOwnedByAnon = owner.ownerType === 'anon'
    ? linkedItems.every(
        (item) =>
          item.owner_type === 'anon' &&
          item.anon_session_id === owner.anonSessionId &&
          item.status === 'ordered'
      )
    : false

  if (!isOwnedByCustomer && !isOwnedByAnon) {
    return NextResponse.json({ error: 'Order does not belong to the current session' }, { status: 403 })
  }

  if (isGift) {
    const { giftCheckoutMode } = await import('@/lib/christmas-gift-mode')
    if (!giftCheckoutMode()) return noStoreJson({ error: 'Gift checkout is unavailable.' }, { status: 409 })
    if (request.headers.get('origin') !== new URL(request.url).origin)
      return noStoreJson({ error: 'Invalid request origin.' }, { status: 403 })
    if (order.order_status !== 'cancelled') {
      const { cancelGiftOrder } = await import('@/lib/christmas-gift-session')
      const { GiftCheckoutError } = await import('@/lib/christmas-gift-quote-server')
      try {
        await cancelGiftOrder(order.order_id, order.checkout_session_id)
      } catch (error) {
        return noStoreJson({ error: error instanceof GiftCheckoutError ? error.message : 'Unable to confirm cancellation. Please try again.' },
          { status: error instanceof GiftCheckoutError ? error.status : 503 })
      }
    }
    return noStoreJson({ orderStatus: 'cancelled' })
  }

  const cartItemIds = linkedItems.map((item) => item.cart_item_id)

  try {
    await releaseOrderDiscount({ orderId: order.order_id })
  } catch (discountError: any) {
    return NextResponse.json(
      { error: discountError?.message || 'Failed to release order discount' },
      { status: 500 }
    )
  }

  const { error: restoreItemsError } = await supabaseAdmin
    .from('cart_items')
    .update({
      status: 'cart',
      order_id: null,
      updated_at: new Date().toISOString(),
    })
    .in('cart_item_id', cartItemIds)

  if (restoreItemsError) {
    return NextResponse.json({ error: 'Failed to restore items to cart' }, { status: 500 })
  }

  const { data: remainingItems, error: remainingItemsError } = await supabaseAdmin
    .from('cart_items')
    .select('cart_item_id')
    .eq('order_id', order.order_id)

  if (remainingItemsError) {
    return NextResponse.json({ error: 'Failed to verify restored items' }, { status: 500 })
  }

  if ((remainingItems ?? []).length > 0) {
    return NextResponse.json(
      { error: 'Order still has linked items after restore' },
      { status: 409 }
    )
  }

  const { error: reminderScheduleError } = await supabaseAdmin
    .from('order_reminder_schedules')
    .delete()
    .eq('order_id', order.order_id)

  if (reminderScheduleError) {
    return NextResponse.json({ error: 'Failed to clear reminder schedules' }, { status: 500 })
  }

  const { error: reminderLogsError } = await supabaseAdmin
    .from('order_reminder_logs')
    .delete()
    .eq('order_id', order.order_id)

  if (reminderLogsError) {
    return NextResponse.json({ error: 'Failed to clear reminder logs' }, { status: 500 })
  }

  const { error: deleteOrderError } = await supabaseAdmin
    .from('orders')
    .delete()
    .eq('order_id', order.order_id)
    .eq('order_status', 'unpaid')

  if (deleteOrderError) {
    return NextResponse.json({ error: 'Failed to delete pending order' }, { status: 500 })
  }

  return NextResponse.json({
    ok: true,
    orderId: order.order_id,
    restoredCartItemIds: cartItemIds,
  })
}
