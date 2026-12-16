import { NextResponse } from 'next/server'
import { removeCheckoutItems } from '@/lib/checkout-removal-server'
import {
  checkoutOwnerErrorResponse,
  resolveCheckoutOwner,
} from '@/lib/checkout-owner'

export async function POST(request: Request) {
  const body = await request.json()
  const cartItemIds = Array.isArray(body?.cartItemIds)
    ? body.cartItemIds
    : Array.isArray(body?.orderIds)
    ? body.orderIds
    : []
  const orderId = body?.orderId ? String(body.orderId) : null

  if (cartItemIds.length === 0) {
    return NextResponse.json({ error: 'Missing cart item IDs' }, { status: 400 })
  }

  let owner
  try {
    owner = (await resolveCheckoutOwner(request, {
      allowAnon: true,
      createAnonIfMissing: false,
      expectedCustomerId: body?.customerId ?? null,
    }))!
  } catch (error) {
    const response = checkoutOwnerErrorResponse(error)
    if (response) return response
    throw error
  }
  return removeCheckoutItems({
    owner, orderId, itemIds: cartItemIds, action: 'return', confirmation: body?.confirmation,
  })
}
