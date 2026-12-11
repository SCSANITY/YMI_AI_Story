import 'server-only'
import { purchasedLineEdition } from '@/lib/package-pricing'
import { supabaseAdmin as db } from '@/lib/supabaseAdmin'
import type { PrintPurchase } from '@/lib/print-purchase'
import { buildManualPrintArtifactClient, MANUAL_PRINT_ARTIFACT_SELECT } from '@/lib/manual-print-artifact-server'
import { loadTrustedOrderLineDedications } from '@/lib/order-materials-server'

export async function printPurchases(finalId: string) {
  const proof = await db.from('final_jobs')
    .select('job_id,order_id,cart_item_id,creation_id,upgrade_id,print_released_at,print_status,print_package_artifact_id')
    .eq('final_job_id', finalId).single()
  if (proof.error) throw proof.error
  const final = proof.data
  const [purchases, artifacts] = await Promise.all([
    db.from('cart_items')
      .select('cart_item_id,order_id,creation_id,quantity,package_type,orders!orders_checkout_id_fkey!inner(display_id,order_status,paid_at,payment_id,shipped_at)')
      .eq('final_job_id',final.job_id).eq('status','ordered').eq('product_type','physical'),
    db.from('final_print_artifacts').select('cart_item_id,status')
      .eq('final_job_id',finalId).in('status',['verified','released']),
  ])
  if (purchases.error) throw purchases.error
  if (artifacts.error) throw artifacts.error
  const ids = purchases.data.map(line => line.cart_item_id)
  const upgrades = ids.length ? await db.from('book_upgrades').select('cart_item_id,upgrade_id')
    .in('cart_item_id', ids).not('paid_at','is',null) : {data:[],error:null}
  if (upgrades.error) throw upgrades.error
  const lines: PrintPurchase[] = []
  for (const row of purchases.data) {
    const order = Array.isArray(row.orders) ? row.orders[0] : row.orders
    const original = row.cart_item_id === final.cart_item_id && row.order_id === final.order_id
    const sameBook = final.creation_id ? row.creation_id === final.creation_id : original
    if (!order?.paid_at || !order.payment_id || !sameBook) continue
    const upgraded = upgrades.data?.find(u => u.cart_item_id === row.cart_item_id)
    if ((upgraded?.upgrade_id ?? null) !== final.upgrade_id) continue
    const released = Boolean(original && (final.print_released_at || final.print_status === 'released')) ||
      artifacts.data.some(a => a.cart_item_id === row.cart_item_id && a.status === 'released')
    if (!released && (order.shipped_at || !['paid','production'].includes(order.order_status))) continue
    const edition = upgraded ? 'supreme' : purchasedLineEdition('physical',row.package_type)
    if (!edition) continue
    lines.push({item:row.cart_item_id,order:row.order_id,displayId:order.display_id || row.order_id,
      quantity:row.quantity,edition:edition === 'supreme' ? 'Hardcover + Voice' : edition === 'basic' ? 'Hardcover' : 'Softcover',released})
  }
  return {lines, final, lineScoped: Boolean(final.upgrade_id || purchases.data.length > 1 ||
    purchases.data.some(p => p.cart_item_id !== final.cart_item_id) || artifacts.data.some(a => a.cart_item_id))}
}

export async function printPurchaseDetail(finalId:string, line:PrintPurchase, ownerItem:string, legacyId:string|null) {
  const artifacts = await db.from('final_print_artifacts').select(MANUAL_PRINT_ARTIFACT_SELECT)
    .eq('final_job_id',finalId).eq('cart_item_id',line.item).in('status',['released','verified'])
    .order('released_at',{ascending:false,nullsFirst:false}).limit(1).maybeSingle()
  if (artifacts.error) throw artifacts.error
  let artifact = artifacts.data
  if (!artifact && line.item === ownerItem && legacyId) {
    const legacy = await db.from('final_print_artifacts').select(MANUAL_PRINT_ARTIFACT_SELECT)
      .eq('final_job_id',finalId).is('cart_item_id',null).eq('artifact_id',legacyId)
      .in('status',['verified','released']).maybeSingle()
    if (legacy.error) throw legacy.error
    artifact = legacy.data
  }
  const dedications = await loadTrustedOrderLineDedications(line.order)
  const dedication = dedications.find(d => d.cartItemId === line.item) ?? null
  return {artifact:artifact ? await buildManualPrintArtifactClient(artifact) : null, legacy:!!artifact && !artifact.cart_item_id, dedication,
    original:line.item === ownerItem}
}

export async function resolvePrintTarget(finalId:string, requested:unknown) {
  const {lines,final,lineScoped} = await printPurchases(finalId)
  if (requested == null && !lineScoped && lines.length === 1 && lines[0].item === final.cart_item_id)
    return {scoped:false,line:lines[0],final}
  const line = lines.find(l => l.item === requested)
  if (!line) throw new Error('Select the purchase for this proof.')
  return {scoped:lineScoped,line,final}
}
