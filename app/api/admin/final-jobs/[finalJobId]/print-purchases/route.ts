import { requireAdminCustomer } from '@/lib/adminAuth'
import { noStoreJson } from '@/lib/http-response'
import { printPurchases, printPurchaseDetail } from '@/lib/print-purchase-server'
import { isUuid } from '@/lib/validators'

export async function GET(request:Request, context:{params:Promise<{finalJobId:string}>}) {
  if (!await requireAdminCustomer()) return noStoreJson({error:'Admin access required'},403)
  const {finalJobId} = await context.params
  const item = new URL(request.url).searchParams.get('item')
  if (!isUuid(finalJobId) || (item !== null && !isUuid(item))) return noStoreJson({error:'Invalid book'},400)
  try {
    const {lines,final,lineScoped} = await printPurchases(finalJobId)
    if (!item) return noStoreJson({lines,lineScoped})
    const line = lines.find(l => l.item === item)
    if (!line) return noStoreJson({error:'This book is no longer linked to this proof.'},409)
    return noStoreJson(await printPurchaseDetail(finalJobId,line,final.cart_item_id,final.print_package_artifact_id))
  } catch {
    return noStoreJson({error:'Could not verify print purchases.'},503)
  }
}
