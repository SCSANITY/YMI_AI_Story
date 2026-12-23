import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadUi } from './helpers/preview-uiux-harness.mjs'
const { buildFinalReviewMutationPlan } = loadUi('src/lib/final-review-mutation-contract.ts')
const { createFinalV3Metadata } = loadUi('src/lib/final-page-metadata.fixture.ts')
const { assertFinalApprovalSources } = loadUi('src/lib/final-review-batch-approval.ts', { '@/lib/supabaseAdmin': {} })

test('all approval routes can authorise only the frozen cover of the matching book and page', async () => {
  const previewId = '00000000-0000-4000-8000-000000000001'
  const scope = { jobId: '00000000-0000-4000-8000-000000000002', finalJobId: 'review', orderId: 'order', cartItemId: 'line' }
  let origin = {data:scope.jobId}
  const pages = createFinalV3Metadata(i => i === 0 ? 40 : 100 + i)
  const preview = { job_id: previewId, bucket: 'raw-private',
    cover_path: `jobs/2026/12/04/${previewId}/attempt_002/output/page_05_full.webp` }
  const opts = { totalPages: 31, jobId: scope.jobId, artworkMode: 'purchased_preview_v1', purchasedPreview: preview,
    reviewPageIndices: pages.map(p => p.page_index), outputAssets: { schema_version: 3, asset_layout: 'single-page', pages } }
  let selected
  const jobRead = {
    select(columns) { selected = columns; return this },
    eq(field, value) { assert.equal(field, 'job_id'); assert.equal(value, scope.jobId); return this },
    async maybeSingle() { return { data: { output_assets: opts.outputAssets, artwork_mode: opts.artworkMode, purchased_preview: preview } } },
  }
  const { loadFinalReviewMutationPlan } = loadUi('src/lib/final-review-mutation-store.ts', {
    '@/lib/supabaseAdmin': { supabaseAdmin: {
      from(table) { assert.equal(table, 'jobs'); return jobRead },
      async rpc(name,args) {
        assert.equal(name,'final_artwork_origin')
        assert.equal(args.p_job,scope.jobId)
        return origin
      }
    } },
  })
  const { purchasedCover: cover } = await loadFinalReviewMutationPlan({ finalJobId: scope.finalJobId, jobId: scope.jobId,
    totalPages: 31, reviewPageIndices: opts.reviewPageIndices })
  assert.ok(selected.includes('artwork_mode:input_snapshot->>final_artwork_mode'))
  assert.ok(selected.includes('purchased_preview:input_snapshot->purchased_preview'))
  const sourcePath = 'jobs/'+scope.jobId+'/artwork/page_40/source.webp'
  assert.deepEqual({ ...cover }, { pageIndex: 40, path: sourcePath })
  const task = { approvedSource: 'ai', pageIndex: 40, sourcePath }
  await assertFinalApprovalSources(scope, [task], cover)
  for (const invalid of [{ ...task, pageIndex: 101 }, { ...task, sourcePath: sourcePath.replace(scope.jobId,'another') },
    { ...task, sourcePath: sourcePath.replace('page_40','page_101') }, { ...task, approvedSource: 'manual' }]) {
    await assert.rejects(assertFinalApprovalSources(scope, [invalid], cover), /Source page/)
  }
  const reload=()=>loadFinalReviewMutationPlan({...scope,totalPages:31,reviewPageIndices:opts.reviewPageIndices})
  origin={data:'00000000-0000-4000-8000-000000000003'}
  const otherTask={...task,sourcePath:sourcePath.replace(scope.jobId,origin.data)}
  const approved=(await reload()).purchasedCover
  await assertFinalApprovalSources(scope,[otherTask],approved)
  for(const wrong of [task,{...otherTask,pageIndex:102},{...otherTask,approvedSource:'manual'}]){
    await assert.rejects(assertFinalApprovalSources(scope,[otherTask,wrong],approved),/Source page/)
  }
  for(const bad of [{error:{message:'invalid binding'}},{data:null},{data:'../other'}]){
    origin=bad
    await assert.rejects(reload,/verify purchased artwork/)
  }
  for (const invalid of [{ ...opts, artworkMode: 'manual' }, { ...opts, purchasedPreview: null },
    { ...opts, purchasedPreview: { ...preview, bucket: 'other' } }, { ...opts, purchasedPreview: { ...preview, job_id: 'other' } }]) {
    const missing = buildFinalReviewMutationPlan(invalid).purchasedCover
    assert.equal(missing, undefined)
    await assert.rejects(assertFinalApprovalSources(scope, [task], missing), /Source page/)
  }
})
