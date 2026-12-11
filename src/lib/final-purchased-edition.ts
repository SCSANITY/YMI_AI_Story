import { purchasedLineEdition } from './package-pricing'

type PurchasedLine = {
  order_id: string | null
  final_job_id: string | null
  creation_id: string | null
  product_type: string | null
  status: string | null
  package_type: string | null
}

export function finalPurchasedEdition(
  job: { order_id: string; job_id: string; creation_id: string | null; upgrade_id?: string | null },
  purchase: PurchasedLine | PurchasedLine[] | null,
) {
  const line = Array.isArray(purchase) ? (purchase.length === 1 ? purchase[0] : null) : purchase
  if (line?.status !== 'ordered' || line.order_id !== job.order_id || line.final_job_id !== job.job_id ||
      !line.creation_id || line.creation_id !== job.creation_id) return null
  const edition = purchasedLineEdition(line.product_type, line.package_type)
  // The database binds an upgrade Final to its settled purchase line.
  return job.upgrade_id && edition === 'basic' ? 'supreme' : edition
}
