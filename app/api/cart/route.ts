import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import {
  checkoutOwnerErrorResponse,
  getRequestAnonSessionId,
  ownerFilter,
  requireCheckoutOrderAccess,
  requireCheckoutOrderReadAccess,
  resolveCheckoutOwner,
} from '@/lib/checkout-owner'
import { filterActiveCartItems } from '@/lib/cart-lifecycle'
import { activeCartUnitPrice, requireCartUnitPrice, CART_PRICE_LOAD_ERROR } from '@/lib/cart-price'
import { parseCartItemQuantity } from '@/lib/cart-quantity'
import { createSignedStorageUrlMap } from '@/lib/storage-signing'
import {
  loadAuthoritativeCreationPackagePrice,
  packagePricingStoreErrorResponse,
} from '@/lib/package-pricing-store'
import { withA9Diagnostics } from '@/lib/a9-diagnostics'

const CART_CACHE_CONTROL = 'private, no-store, max-age=0'
const CART_COVER_TTL_SECONDS = 60 * 10

function cartJson(body: unknown, init?: { status?: number }) {
  return NextResponse.json(body, {
    ...init,
    headers: {
      'Cache-Control': CART_CACHE_CONTROL,
    },
  })
}

export async function GET(request: Request) {
  return withA9Diagnostics(() => getCart(request))
}

async function getCart(request: Request) {
  const url = new URL(request.url)
  const customerId = url.searchParams.get('customerId')
  const statusParam = url.searchParams.get('status')
  const orderIdParam = url.searchParams.get('orderId')
  const idsParam = url.searchParams.get('ids')
  const ids = idsParam
    ? idsParam
        .split(',')
        .map((value) => value.trim())
        .filter((value) => value.length > 0)
    : []

  let owner
  try {
    owner = (await resolveCheckoutOwner(request, {
      allowAnon: true,
      createAnonIfMissing: false,
      expectedCustomerId: customerId,
      optional: true,
      verification: 'claims',
    }))!
  } catch (error) {
    const response = checkoutOwnerErrorResponse(error)
    if (response) return response
    throw error
  }

  if (!owner) {
    return cartJson({ items: [] })
  }

  // Order restore reads must authorize the order first and then query through
  // the identity that actually owns it: a signed-in customer whose guest order
  // is not yet claimed reads it back via the anon cookie fallback, and the
  // cart RPC must use that anon filter to return the rows.
  let readOwner = owner
  if (orderIdParam) {
    try {
      const access = await requireCheckoutOrderReadAccess(orderIdParam, owner, {
        fallbackAnonSessionId: getRequestAnonSessionId(request),
      })
      readOwner = access.readOwner
    } catch (error) {
      const response = checkoutOwnerErrorResponse(error)
      if (response) return response
      throw error
    }
  }

  const filter = ownerFilter(readOwner)
  const isActiveCartRequest =
    ids.length === 0 &&
    !orderIdParam &&
    (!statusParam || statusParam === 'cart')

  // S-C1: cart lines + nested creation/template/pricing + linked order states
  // + cover path arrive from one read-only RPC; lifecycle filtering, pricing
  // and cover signing stay here.
  const { data: page, error } = await supabaseAdmin.rpc('get_cart_page', {
    p_owner_type: filter.owner_type,
    p_owner_id: filter.value,
    p_ids: ids,
    p_order_id: orderIdParam,
    p_status: statusParam,
  })

  if (error) {
    return cartJson({ error: 'Failed to load cart' }, { status: 500 })
  }

  type CartRow = {
    cart_item_id?: string | null
    status?: string | null
    order_id?: string | null
    price_at_purchase?: number | null
    creations?: { preview_job_id?: string | null; customize_snapshot?: { edition?: string } } | null
    _cover_state?: string | null
    _cover_bucket?: unknown
    _cover_path?: string | null
    [key: string]: unknown
  }
  let cartItems: CartRow[] = (Array.isArray(page?.items) ? page.items : []) as CartRow[]
  if (isActiveCartRequest) {
    const linkedOrders = (Array.isArray(page?.linkedOrders) ? page.linkedOrders : []) as Array<{
      order_id: string
      order_status: string | null
      payment_id: string | null
    }>
    cartItems = filterActiveCartItems(cartItems, linkedOrders)
  }
  // Read-only projection: active carts follow Catalog; checkout/history keep
  // their persisted amount. Neither path writes price_at_purchase during GET.
  try {
    cartItems = cartItems.map(row => ({
      ...row,
      unit_price_usd: isActiveCartRequest ? activeCartUnitPrice(row) : requireCartUnitPrice(row.price_at_purchase),
    }))
  } catch {
    return cartJson({ error: CART_PRICE_LOAD_ERROR }, { status: 503 })
  }

  const signedCovers = await createSignedStorageUrlMap(
    cartItems
      .filter((row) => row._cover_state === 'signable' && typeof row._cover_path === 'string' && row._cover_path.length > 0)
      .map((row) => ({
        key: String(row.cart_item_id),
        bucket: typeof row._cover_bucket === 'string' && row._cover_bucket ? row._cover_bucket : 'raw-private',
        path: String(row._cover_path),
        expiresIn: CART_COVER_TTL_SECONDS,
      }))
  )

  const enriched = cartItems.map((row) => {
    const publicRow = { ...row }
    delete publicRow._cover_state
    delete publicRow._cover_bucket
    delete publicRow._cover_path
    const signedUrl = signedCovers.get(String(row.cart_item_id ?? '')) ?? null
    return {
      ...publicRow,
      preview_cover_url: signedUrl,
      preview_cover_status:
        row._cover_state === 'signable'
          ? signedUrl
            ? 'ready'
            : 'pending'
          : row._cover_state === 'pending'
            ? 'pending'
            : 'unavailable',
    }
  })

  const line = cartItems[0]
  if (orderIdParam && line && (line.package_type === 'digital' || line.creations?.customize_snapshot?.edition === 'original') &&
      cartItems.length === 1 && line.cart_item_id && line.status === 'ordered' && line.order_id === orderIdParam && line.quantity === 1) {
    const { readOriginalBookPurchase } = await import('@/lib/original-book-purchase')
    const purchase = await readOriginalBookPurchase(orderIdParam, line.cart_item_id)
    if (purchase && purchase.format === line.package_type) {
      const { templateStorageUrl } = await import('@/lib/book-catalog')
      return cartJson({
        items: [{ ...enriched[0], preview_cover_url: templateStorageUrl(purchase.coverPath), preview_cover_status: 'ready' }],
        originalEdition: true,
        originalPdf: purchase.format === 'digital',
      })
    }
    if (line.creations?.customize_snapshot?.edition === 'original') {
      return cartJson({ error: 'Original edition purchase could not be verified' }, { status: 409 })
    }
  }
  return cartJson({ items: enriched })
}

export async function POST(request: Request) {
  const body = await request.json()
  const creationId = body?.creationId ?? body?.creation_id
  const status = body?.status ?? 'draft'
  let quantity: number

  if (!creationId) {
    return NextResponse.json({ error: 'Missing creationId' }, { status: 400 })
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

  if (body?.orderId) {
    try {
      await requireCheckoutOrderAccess(String(body.orderId), owner, { requireUnpaid: true })
    } catch (error) {
      const response = checkoutOwnerErrorResponse(error)
      if (response) return response
      throw error
    }
  }
  try {
    quantity = parseCartItemQuantity(body?.quantity)
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid quantity' }, { status: 400 })
  }

  let pricing
  try {
    pricing = await loadAuthoritativeCreationPackagePrice({ creationId: String(creationId), owner })
  } catch (error) {
    const response = packagePricingStoreErrorResponse(error)
    if (response) return response
    throw error
  }

  if (body.expectedFormat && pricing.packageType !== body.expectedFormat) {
    return NextResponse.json({ error: 'The format changed. Refresh your preview.' }, { status: 409 })
  }
  const { data: cartItem, error } = await supabaseAdmin
    .from('cart_items')
    .insert({
      owner_type: owner.ownerType,
      anon_session_id: owner.ownerType === 'anon' ? owner.anonSessionId : null,
      customer_id: owner.ownerType === 'customer' ? owner.customerId : null,
      creation_id: creationId,
      product_type: pricing.productType,
      package_type: pricing.packageType,
      package_price_version: pricing.packagePriceVersion,
      status,
      quantity,
      price_at_purchase: pricing.priceAtPurchase,
      order_id: body?.orderId ?? null,
    })
    .select('cart_item_id')
    .single()

  if (error?.code === 'PT409') {
    return NextResponse.json({ error: 'This book changed. Refresh your cart.', code: 'cart_format_conflict' }, { status: 409 })
  }
  if (error || !cartItem) {
    return NextResponse.json(
      { error: 'Failed to create cart item', details: error?.message ?? null },
      { status: 500 }
    )
  }

  if (creationId) {
    const { data: creation } = await supabaseAdmin
      .from('creations')
      .select('preview_job_id')
      .eq('creation_id', creationId)
      .maybeSingle()

    if (creation?.preview_job_id) {
      await supabaseAdmin
        .from('jobs')
        .update({
          cart_item_id: cartItem.cart_item_id,
          updated_at: new Date().toISOString(),
        })
        .eq('job_id', creation.preview_job_id)
        .is('cart_item_id', null)
    }
  }

  return NextResponse.json({
    cartItemId: cartItem.cart_item_id,
    packageType: pricing.packageType,
    productType: pricing.productType,
    priceAtPurchase: pricing.priceAtPurchase,
    packagePriceVersion: pricing.packagePriceVersion,
  })
}

export async function PATCH(request: Request) {
  const body = await request.json()
  const cartItemId = body?.cartItemId ?? body?.cart_item_id
  let quantity: number | undefined
  if (body?.quantity !== undefined) {
    try {
      quantity = parseCartItemQuantity(body.quantity)
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid quantity' }, { status: 400 })
    }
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

  if (!cartItemId) {
    return NextResponse.json({ error: 'Missing cartItemId' }, { status: 400 })
  }

  if (body?.orderId) {
    try {
      await requireCheckoutOrderAccess(String(body.orderId), owner, { requireUnpaid: true })
    } catch (error) {
      const response = checkoutOwnerErrorResponse(error)
      if (response) return response
      throw error
    }
  }


  const { data: existingItem, error: existingItemError } = await supabaseAdmin
    .from('cart_items')
    .select('cart_item_id, creation_id, order_id, payment_id, package_type')
    .eq('owner_type', filter.owner_type)
    .eq(filter.column, filter.value)
    .eq('cart_item_id', cartItemId)
    .maybeSingle()

  if (existingItemError) {
    return NextResponse.json({ error: 'Failed to load cart item' }, { status: 500 })
  }
  if (!existingItem?.cart_item_id || !existingItem.creation_id) {
    return NextResponse.json({ error: 'Cart item not found' }, { status: 404 })
  }
  if (existingItem.payment_id) {
    return NextResponse.json({ error: 'Paid cart items cannot be changed' }, { status: 409 })
  }
  if (body?.orderId && existingItem.order_id && String(body.orderId) !== String(existingItem.order_id)) {
    return NextResponse.json({ error: 'Cart item belongs to another order' }, { status: 409 })
  }
  if (existingItem.order_id) {
    try {
      await requireCheckoutOrderAccess(String(existingItem.order_id), owner, { requireUnpaid: true })
    } catch (error) {
      const response = checkoutOwnerErrorResponse(error)
      if (response) return response
      throw error
    }
  }

  let pricing
  try {
    pricing = await loadAuthoritativeCreationPackagePrice({
      creationId: String(existingItem.creation_id),
      owner,
    })
  } catch (error) {
    const response = packagePricingStoreErrorResponse(error)
    if (response) return response
    throw error
  }

  if (pricing.packageType !== existingItem.package_type ||
      (body.expectedFormat && pricing.packageType !== body.expectedFormat)) {
    return NextResponse.json({ error: 'The format changed. Refresh your cart.' }, { status: 409 })
  }
  const updatePayload = {
    product_type: pricing.productType,
    package_type: pricing.packageType,
    package_price_version: pricing.packagePriceVersion,
    quantity,
    price_at_purchase: pricing.priceAtPurchase,
    // A guest's ownership check requires every linked line to remain ordered.
    status: existingItem.order_id ? 'ordered' : body?.status ?? undefined,
    order_id: body?.orderId ?? undefined,
    updated_at: new Date().toISOString(),
  }

  const query = supabaseAdmin.from('cart_items').update(updatePayload)
    .eq('owner_type', filter.owner_type)
    .eq(filter.column, filter.value)
    .eq('cart_item_id', cartItemId)
    .eq('package_type', pricing.packageType)
    .is('payment_id', null)

  // A concurrent Cart selection may have detached or ordered the line since our read.
  const sameLink = existingItem.order_id ? query.eq('order_id', existingItem.order_id) : query.is('order_id', null)
  const { data: updated, error } = await sameLink.select('cart_item_id').maybeSingle()

  if (error) {
    return NextResponse.json({ error: 'Failed to update cart item' }, { status: 500 })
  }

  if (!updated?.cart_item_id) {
    return NextResponse.json({ error: 'Your cart changed. Refresh your cart.', code: 'cart_format_conflict' }, { status: 409 })
  }

  if (existingItem.creation_id) {
    const { data: creation } = await supabaseAdmin
      .from('creations')
      .select('preview_job_id')
      .eq('creation_id', existingItem.creation_id)
      .maybeSingle()

    if (creation?.preview_job_id) {
      await supabaseAdmin
        .from('jobs')
        .update({
          cart_item_id: cartItemId,
          updated_at: new Date().toISOString(),
        })
        .eq('job_id', creation.preview_job_id)
        .is('cart_item_id', null)
    }
  }

  return NextResponse.json({
    ok: true,
    cartItemId: updated.cart_item_id,
    packageType: pricing.packageType,
    productType: pricing.productType,
    priceAtPurchase: pricing.priceAtPurchase,
    packagePriceVersion: pricing.packagePriceVersion,
  })
}

export async function DELETE(request: Request) {
  const body = await request.json()
  const cartItemId = body?.cartItemId ?? body?.cart_item_id
  const customerId = body?.customerId ?? null

  if (!cartItemId) {
    return NextResponse.json({ error: 'Missing cartItemId' }, { status: 400 })
  }

  let owner
  try {
    owner = (await resolveCheckoutOwner(request, {
      allowAnon: true,
      createAnonIfMissing: true,
      expectedCustomerId: customerId,
    }))!
  } catch (error) {
    const response = checkoutOwnerErrorResponse(error)
    if (response) return response
    throw error
  }
  const filter = ownerFilter(owner)

  // Only an explicit order selection may detach an ordered line. Stale unbound deletes still fail.
  if (body?.orderId) {
    const { removeCheckoutItems } = await import('@/lib/checkout-removal-server')
    return removeCheckoutItems({
      owner, orderId: String(body.orderId), itemIds: [cartItemId], action: 'remove', confirmation: body.confirmation,
    })
  }

  const { data: existingItem, error: existingItemError } = await supabaseAdmin
    .from('cart_items')
    .select('cart_item_id, status, order_id, payment_id')
    .eq('cart_item_id', cartItemId)
    .eq('owner_type', filter.owner_type)
    .eq(filter.column, filter.value)
    .maybeSingle()

  if (existingItemError) {
    return NextResponse.json({ error: 'Failed to load cart item' }, { status: 500 })
  }
  if (!existingItem?.cart_item_id) {
    return NextResponse.json({ error: 'Cart item not found' }, { status: 404 })
  }
  if (existingItem.payment_id) {
    return NextResponse.json({ error: 'Paid cart items cannot be deleted' }, { status: 409 })
  }
  if (existingItem.order_id || existingItem.status !== 'cart') {
    return NextResponse.json(
      { error: 'Checkout items must be returned to the cart before deletion' },
      { status: 409 }
    )
  }

  const { data: deleted, error } = await supabaseAdmin
    .from('cart_items')
    .delete()
    .eq('cart_item_id', cartItemId)
    .eq('owner_type', filter.owner_type)
    .eq(filter.column, filter.value)
    .eq('status', 'cart')
    .is('order_id', null)
    .is('payment_id', null)
    .is('final_job_id', null)
    .select('cart_item_id')
    .maybeSingle()

  if (error) {
    return NextResponse.json({ error: 'Failed to cancel cart item' }, { status: 500 })
  }
  if (!deleted?.cart_item_id) {
    return NextResponse.json({ error: 'Cart item changed before deletion' }, { status: 409 })
  }

  return NextResponse.json({ ok: true })
}
