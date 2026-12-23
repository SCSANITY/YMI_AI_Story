import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function read(relativePath) {
  return readFile(path.join(root, relativePath), 'utf8')
}

test('one released customer PDF fact drives delivery, download, and the per-book release boundary', async () => {
  const finalReview = await read('src/lib/finalReview.ts')
  const purchaseState = await read('src/lib/purchase-state.ts')
  const ordersList = await read('app/api/orders/route.ts')
  const orderDetail = await read('app/api/orders/[orderId]/route.ts')
  const customerOrderReadModel = await read('src/lib/customer-orders-server.ts')

  const releaseWrite = finalReview.indexOf("rpc('publish_final_proof'")
  const signedDownload = finalReview.indexOf('.createSignedUrl(pdfPath')
  const delivery = finalReview.indexOf('sendOrderDeliveryEmail({')
  assert.ok(releaseWrite >= 0)
  assert.ok(releaseWrite < signedDownload && signedDownload < delivery)
  assert.match(finalReview, /buildPersonalizedBookPdfFileName\(displayTitle\)/)

  assert.match(purchaseState, /loadReleasedFinalPdfAssetsByJobId[\s\S]*isFinalJobReleased\(finalJob\)/)
  assert.match(ordersList, /loadCustomerOrders/)
  assert.match(orderDetail, /loadCustomerOrders/)
  assert.match(customerOrderReadModel, /loadReleasedFinalPdfAssetsByJobId\(finalJobIds, options\.reference/)
  assert.match(customerOrderReadModel, /final_pdf_url:\s*finalPdfUrlMap/)
})

test('manual Print Release records the print artifact without changing customer order state', async () => {
  const printRelease = await read(
    'app/api/admin/final-jobs/[finalJobId]/release-print/route.ts'
  )

  assert.match(printRelease, /rpc\(['"]materials_release_print_with_notice['"]/)
  assert.match(printRelease, /expectedArtifactId/)
  assert.doesNotMatch(printRelease, /from\(['"]orders['"]\)/)
  assert.doesNotMatch(printRelease, /order_status|advanceOrdersToProduction|send.*Email/)
})

test('released Reader returns signed pages and never exposes private storage paths', async () => {
  const reader = await read('app/api/my-books/[creationId]/reader/route.ts')
  const responseStart = reader.lastIndexOf('return privateJson({')
  const response = reader.slice(responseStart)

  assert.match(reader, /path:\s*page\.approvedPath/)
  assert.match(response, /pages:\s*signedReaderPages/)
  assert.doesNotMatch(response, /approvedPath|approved_output_path|pdfPath|pdf_path/)
})

test('Buy Again recovers only a job for this purchase before creating an independent proof', async () => {
  const fulfillment = await read('src/lib/orderFulfillment.ts')
  const recover = fulfillment.indexOf('const existingJobsByCartItem = await loadFinalJobIdsByCartItem')
  const missing = fulfillment.indexOf('const missingJobItems = cartItems.filter', recover)
  const insert = fulfillment.indexOf('.insert(pending)', missing)
  assert.ok(recover >= 0 && recover < missing && missing < insert)
  assert.doesNotMatch(fulfillment, /loadReusableFinalJobs/)
  assert.match(fulfillment, /\.in\('cart_item_id', cartItemIds\)/)
  assert.match(
    fulfillment,
    /update\(\{ final_job_id: jobId,[\s\S]*?\.is\(['"]final_job_id['"], null\)/
  )
  assert.match(fulfillment, /\.from\(['"]final_jobs['"]\)[\s\S]*?\.in\(['"]job_id['"], allJobIds\)/)
})
