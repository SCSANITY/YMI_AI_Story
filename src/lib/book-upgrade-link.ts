import 'server-only'
import { createHmac } from 'node:crypto'
import { matchesSecret } from '@/lib/secret-compare'
import { getSiteUrl } from '@/lib/site-url'
import { isUuid } from '@/lib/validators'

type Grant = { orderId: string; itemId: string; source: string; revision: number }

// The live SQL quote enforces delivery time, print state and the payment deadline.
function signature({ orderId, itemId, source, revision }: Grant) {
  const secret = process.env.BOOK_UPGRADE_LINK_SECRET?.trim()
  if (!secret || secret.length < 32) throw new Error('Upgrade link signing unavailable')
  return createHmac('sha256', secret)
    .update(JSON.stringify(['book-upgrade-v1', orderId, itemId, source, revision]))
    .digest('base64url')
}

export function upgradeLink(grant: Grant) {
  const url = new URL('/orders/' + grant.orderId + '/upgrade', getSiteUrl())
  url.hash = new URLSearchParams({
    item: grant.itemId, grant: [grant.source, grant.revision, signature(grant)].join('.'),
  }).toString()
  return url.href
}

export function verifyUpgradeLink(orderId: string, itemId: string, token: unknown) {
  if (typeof token !== 'string' || token.length > 100) return null
  const [source, raw, mac, ...extra] = token.split('.')
  const revision = Number(raw)
  if (extra.length || !isUuid(source) || !Number.isSafeInteger(revision) || revision < 1 ||
      String(revision) !== raw || !matchesSecret(mac, signature({ orderId, itemId, source, revision }))) return null
  return { source, revision }
}
