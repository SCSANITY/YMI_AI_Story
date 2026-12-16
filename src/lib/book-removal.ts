export type BookRemoval = 'return' | 'remove'

export async function requestBookRemoval(action: BookRemoval, itemId: string, orderId: string | null,
  customerId: string | null, confirm: () => Promise<boolean>, current: () => boolean) {
  const checkout = action === 'return'
  const selection = checkout ? { cartItemIds: [itemId] } : { cartItemId: itemId }
  const send = (confirmation?: string) => fetch(checkout ? '/api/orders/cancel' : '/api/cart', {
    method: checkout ? 'POST' : 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ ...selection, customerId, orderId, confirmation }),
  })
  let response = await send()
  let body = await response.json()
  if (!current()) return { status: 'cancelled' } as const
  if (response.status === 409 && body?.code === 'confirm_removal' && typeof body.confirmation === 'string') {
    if (!await confirm() || !current()) return { status: 'cancelled' } as const
    response = await send(body.confirmation)
    body = await response.json()
  }
  if (!current()) return { status: 'cancelled' } as const
  if (!response.ok || body?.ok !== true) return { status: 'failed', error: body?.error as string | undefined } as const
  return { status: 'saved' } as const
}
