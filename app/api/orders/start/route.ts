import { after, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import {
  checkoutOwnerErrorResponse,
  ownerFilter,
  requireCheckoutOrderAccess,
  resolveCheckoutOwner,
} from '@/lib/checkout-owner'
import {
  loadAuthoritativeCreationPackagePrice,
  packagePricingStoreErrorResponse,
} from '@/lib/package-pricing-store'
import { parseCartItemQuantity } from '@/lib/cart-quantity'
import { registerUnpaidReminder } from '@/lib/unpaid-reminder-server'

export async function POST(request: Request) {
  const body = await request.json()
  const items = Array.isArray(body?.items) ? body.items : []
  const incomingOrderId = body?.orderId ?? null
  const orderEmail = body?.email ?? null

  if (items.length === 0) {
    return NextResponse.json({ error: 'No order items' }, { status: 400 })
  }

  let owner
  try {
    owner = (await resolveCheckoutOwner(request, {
      allowAnon: true,
      createAnonIfMissing: true,
      expectedCustomerId: body?.customerId ?? null,
    }))!
  } catch (error) {
    const response = checkoutOwnerErrorResponse(error)
    if (response) return response
    throw error
  }
  const filter = ownerFilter(owner)

  const missingCreation = items.some((item: any) => {
    const cartItemId = item?.cartItemId || item?.cart_item_id || item?.id || null
    if (cartItemId) return false
    const creationId = item?.creationId || item?.creation_id || null
    return !creationId
  })

  if (missingCreation) {
    return NextResponse.json({ error: 'Missing creationId' }, { status: 400 })
  }

  const conflict = () => NextResponse.json(
    { code: 'cart_format_conflict', error: 'Your books changed. Refresh your cart before continuing.' }, { status: 409 }
  )
  let orderId = incomingOrderId as string | null

  if (!orderId) {
    const existingIds = items
      .map((item: any) => item?.cartItemId || item?.cart_item_id || item?.id || null)
      .filter((id: string | null) => typeof id === 'string' && id.length > 0)
    if (existingIds.length) {
      const { data: existing } = await supabaseAdmin
        .from('cart_items')
        .select('cart_item_id, order_id')
        .in('cart_item_id', existingIds)
        .eq('owner_type', filter.owner_type)
        .eq(filter.column, filter.value)
        .not('order_id', 'is', null)
        .limit(1)
        .maybeSingle()
      if (existing?.order_id) {
        orderId = existing.order_id
      }
    }
  }

  // Inferred order IDs are subject to the same unpaid ownership gate as explicit IDs.
  if (orderId) {
    try {
      const order = await requireCheckoutOrderAccess(orderId, owner, { requireUnpaid: true })
      orderId = order.order_id
    } catch (error) {
      const response = checkoutOwnerErrorResponse(error)
      if (response) return response
      throw error
    }
  }

  const resolvedItems: Array<{
    cartItemId: string | null
    linkedOrderId: string | null
    creationId: string
    quantity: number
    pricing: Awaited<ReturnType<typeof loadAuthoritativeCreationPackagePrice>>
  }> = []

  // Resolve every selected package before creating an unpaid order, so invalid
  // pricing cannot leave an empty order behind.
  for (const item of items) {
    const cartItemId = item?.cartItemId || item?.cart_item_id || item?.id || null
    let persistedFormat: string | null = null
    let linkedOrderId: string | null = null
    let creationId = item?.creationId || item?.creation_id || null

    if (cartItemId) {
      const { data: existingItem, error: existingItemError } = await supabaseAdmin
        .from('cart_items')
        .select('cart_item_id, creation_id, order_id, payment_id, package_type')
        .eq('cart_item_id', cartItemId)
        .eq('owner_type', filter.owner_type)
        .eq(filter.column, filter.value)
        .maybeSingle()

      if (existingItemError || !existingItem?.cart_item_id || !existingItem.creation_id) {
        return NextResponse.json({ error: 'Cart item not found' }, { status: 404 })
      }
      if (existingItem.payment_id) {
        return NextResponse.json({ error: 'Paid cart items cannot be reused' }, { status: 409 })
      }
      if (existingItem.order_id && existingItem.order_id !== orderId) {
        return NextResponse.json({ error: 'Cart item belongs to another order' }, { status: 409 })
      }
      linkedOrderId = existingItem.order_id ?? null
      persistedFormat = existingItem.package_type
      creationId = existingItem.creation_id
    }

    if (!creationId) {
      return NextResponse.json({ error: 'Missing creationId' }, { status: 400 })
    }

    let pricing
    try {
      pricing = await loadAuthoritativeCreationPackagePrice({
        creationId: String(creationId),
        owner,
      })
    } catch (error) {
      const response = packagePricingStoreErrorResponse(error)
      if (response) return response
      throw error
    }

    if ((cartItemId && pricing.packageType !== persistedFormat) ||
        (item?.expectedFormat && item.expectedFormat !== pricing.packageType)) {
      return NextResponse.json({ error: 'The format changed. Refresh your cart.' }, { status: 409 })
    }
    let quantity: number
    try {
      quantity = parseCartItemQuantity(item?.quantity)
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid quantity' }, { status: 400 })
    }

    resolvedItems.push({
      linkedOrderId,
      cartItemId,
      creationId: String(creationId),
      quantity,
      pricing,
    })
  }

  // Cart sends the complete selection. An explicit order ID means incremental
  // additions from Checkout, which must never release the other books.
  const reselect = orderId && !incomingOrderId && resolvedItems.every(item => item.cartItemId)
  if (reselect && body?.selectionSource !== 'cart' && body?.selectionSource !== 'preview') return conflict()
  let restoredDiscounts
  let directItemId: string | null = null
  if (reselect) {
    const { data, error } = await supabaseAdmin.rpc('reselect_unpaid_cart', {
      p_owner_type: filter.owner_type, p_owner_id: filter.value, p_order_id: orderId,
      p_lines: resolvedItems.map(({cartItemId, quantity, pricing}) => ({
        id: cartItemId, qty: quantity, fmt: pricing.packageType,
        price: pricing.priceAtPurchase, version: pricing.packagePriceVersion,
      })),
    })
    if (error || data !== true) return conflict()
    const { getOrderDiscountSummary } = await import('@/lib/discounts')
    restoredDiscounts = await getOrderDiscountSummary(orderId!)
  } else if (!orderId && resolvedItems.length === 1 && !resolvedItems[0].cartItemId) {
    const {creationId, quantity, pricing} = resolvedItems[0]
    const { data, error } = await supabaseAdmin.rpc('start_preview_order', {
      p_owner_type: filter.owner_type, p_owner_id: filter.value, p_creation_id: creationId,
      p_quantity: quantity, p_email: orderEmail ?? null, p_package: pricing.packageType,
      p_version: pricing.packagePriceVersion, p_price: pricing.priceAtPurchase,
    })
    if (error?.code === 'PT409' && error.message === 'cart_line_active') {
      return NextResponse.json({ code: 'cart_line_active', error: 'This book is already in your cart. Review the quantity in Cart.' }, { status: 409 })
    }
    if (error || !data?.orderId || !data?.cartItemId) return conflict()
    orderId = data.orderId
    directItemId = data.cartItemId
  } else if (!orderId) {
    const { data: order, error: orderError } = await supabaseAdmin
      .from('orders')
      .insert({
        payment_id: null,
        customer_id: owner.ownerType === 'customer' ? owner.customerId : null,
        email: orderEmail ?? null,
        shipping_address: {},
        shipping_amount_usd: 0,
        shipping_rate_snapshot: null,
        shipping_method: null,
        shipping_zone_code: null,
        billing_address: null,
        order_status: 'unpaid',
      })
      .select('order_id')
      .single()

    if (orderError || !order) {
      return NextResponse.json({ error: 'Failed to create order' }, { status: 500 })
    }
    orderId = order.order_id
  }

  const cartItemIds: string[] = []
  const pricedItems: Array<{
    cartItemId: string
    packageType: string
    productType: string
    priceAtPurchase: number
    packagePriceVersion: number
  }> = []

  for (const item of resolvedItems) {
    const { cartItemId, creationId, quantity, pricing } = item

    if (directItemId || (reselect && cartItemId)) {
      const id = directItemId ?? cartItemId!
      cartItemIds.push(id)
      pricedItems.push({ cartItemId: id, packageType: pricing.packageType, productType: pricing.productType,
        priceAtPurchase: pricing.priceAtPurchase, packagePriceVersion: pricing.packagePriceVersion })
      continue
    }
    if (cartItemId) {
      const update = supabaseAdmin
        .from('cart_items')
        .update({
          owner_type: owner.ownerType,
          anon_session_id: owner.ownerType === 'anon' ? owner.anonSessionId : null,
          customer_id: owner.ownerType === 'customer' ? owner.customerId : null,
          status: 'ordered',
          order_id: orderId,
          quantity,
          product_type: pricing.productType,
          package_type: pricing.packageType,
          package_price_version: pricing.packagePriceVersion,
          price_at_purchase: pricing.priceAtPurchase,
          updated_at: new Date().toISOString(),
        })
        .eq('cart_item_id', cartItemId)
        .eq('owner_type', filter.owner_type)
        .eq(filter.column, filter.value)
        .eq('package_type', pricing.packageType)
        .is('payment_id', null)
      const sameLink = item.linkedOrderId ? update.eq('order_id', item.linkedOrderId) : update.is('order_id', null)
      const { data: updated, error: updateError } = await sameLink.select('cart_item_id')

      if (updateError || !updated || updated.length === 0) {
        return conflict()
      }
      cartItemIds.push(cartItemId)
      pricedItems.push({
        cartItemId,
        packageType: pricing.packageType,
        productType: pricing.productType,
        priceAtPurchase: pricing.priceAtPurchase,
        packagePriceVersion: pricing.packagePriceVersion,
      })
      continue
    }

    const { data: cartItem, error: insertError } = await supabaseAdmin
      .from('cart_items')
      .insert({
        owner_type: owner.ownerType,
        anon_session_id: owner.ownerType === 'anon' ? owner.anonSessionId : null,
        customer_id: owner.ownerType === 'customer' ? owner.customerId : null,
        creation_id: creationId,
        product_type: pricing.productType,
        package_type: pricing.packageType,
        package_price_version: pricing.packagePriceVersion,
        status: 'ordered',
        order_id: orderId,
        quantity,
        price_at_purchase: pricing.priceAtPurchase,
      })
      .select('cart_item_id')
      .single()

    if (insertError?.code === 'PT409') return conflict()
    if (insertError || !cartItem) {
      return NextResponse.json({ error: 'Failed to create cart item' }, { status: 500 })
    }

    cartItemIds.push(cartItem.cart_item_id)
    pricedItems.push({
      cartItemId: cartItem.cart_item_id,
      packageType: pricing.packageType,
      productType: pricing.productType,
      priceAtPurchase: pricing.priceAtPurchase,
      packagePriceVersion: pricing.packagePriceVersion,
    })
  }

  const reminderOrderId = orderId
  if (reminderOrderId) {
    try {
      // Keep the durable task even if the server stops after the response.
      const dispatch = await registerUnpaidReminder(reminderOrderId)
      if (dispatch) after(async () => {
        try {
          await dispatch()
        } catch {
          console.warn('[unpaid-reminders] initial dispatch deferred to recovery')
        }
      })
    } catch {
      // Checkout remains usable even if reminder registration is unavailable.
      console.error('[unpaid-reminders] initial task could not be registered', { orderId: reminderOrderId })
    }
  }

  return NextResponse.json({ cartItemIds, orderId, items: pricedItems, discounts: restoredDiscounts })
}
