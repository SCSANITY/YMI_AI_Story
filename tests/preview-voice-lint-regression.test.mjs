import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { loadUi, uiNodes } from './helpers/preview-uiux-harness.mjs'

const noop = () => {}

test('after an owner change a replacement photo only clears the current creation cache', async () => {
  const source = readFileSync(new URL('../components/PersonalizePage.tsx', import.meta.url), 'utf8')
  const page = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const declarations = new Map()
  function visit(node) {
    if (ts.isVariableDeclaration(node)) declarations.set(node.name.getText(page), node.initializer)
    ts.forEachChild(node, visit)
  }
  visit(page)
  const [fn, deps] = declarations.get('startPreviewVariantGeneration').arguments
  assert.ok(deps.elements.some(d => d.getText(page) === 'personalizeDraftOwnerKey'))
  const script = ts.transpileModule(`
    const personalizeDraftOwnerKey = ${declarations.get('personalizeDraftOwnerKey').getText(page)}
    const photoScope = ${declarations.get('photoScope').getText(page)}
    const generate = ${fn.getText(page)}
    generate
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

  for (const customerId of ['alice', 'bob', null]) {
    const removed = []
    const owner = customerId ? 'customer:' + customerId : 'anonymous-session'
    const ctx = {
      bookID: 'book', user: customerId ? { customerId } : null,
      window: { crypto: { randomUUID: () => 'request' }, sessionStorage: { removeItem: key => removed.push(key) } },
      photoPreparation: { isCurrent: () => true, clear: noop },
      creationIdRef: { current: 'source' }, previewJobIdRef: { current: 'job' },
      previewVariantGenerationRef: { current: false }, previewVariantPhotoUrlsRef: { current: new Set() },
      selectedPreviewCreationIdRef: {}, queuedPurchaseBookTypeRef: {}, purchaseBookTypeRef: {},
      restoredPreviewGroup: { ready: true }, isPreviewVariantLimitReached: false,
      URL: { createObjectURL: () => 'blob:photo', revokeObjectURL: noop },
      ensurePreviewVariantSession: () => 'session', ensureCurrentPurchaseConfiguration: async () => true,
      uploadUserAsset: async () => ({ bucket: 'fake' }),
      createPreviewVersion: async () => ({ creationId: 'new', jobId: 'new-job', sessionVariantCount: 1 }),
      watchPreviewJob: async () => ({ assets: { coverUrl: 'cover' } }),
      resolvePreviewVariantError: error => { throw error },
      selectPreviewJobId: noop, cancelPreviewWatch: noop, resetBookNavigation: noop, replacePreviewUrl: noop,
    }
    for (const [, setter] of fn.getText(page).matchAll(/\b(set[A-Z]\w+)\(/g)) ctx[setter] = noop
    const generate = vm.runInNewContext(script, ctx)
    await generate({ intent: { scope: 'book:customer:previous' } }, 'source', 'job')
    assert.deepEqual(removed, [])
    await generate({ intent: { scope: 'book:' + owner } }, 'source', 'job')
    assert.deepEqual(removed, ['ymi_creation_' + owner + '_new', 'ymi_preview_new'])
  }
})

test('upload preview creates a URL only on attachment and releases it on replacement or close', () => {
  const revoked = []
  const created = []
  const { SignatureVoiceDialog } = loadUi('components/personalize/SignatureVoiceDialog.tsx', {
    react: { useCallback: fn => fn, useRef: current => ({ current }), useEffect: noop, useState: v => [v, noop] },
    'react-dom': { createPortal: child => child },
    './VoiceMethods': { VoiceMethods: 'methods' },
    '@/components/Button': { Button: 'button' },
    '@/components/personalize/PrivacyReassurance': { PrivacyReassurance: 'privacy' },
    '@/lib/userAssetsStorage': {},
  }, {
    document: { body: {} },
    URL: { createObjectURL: file => 'blob:' + created.push(file), revokeObjectURL: url => revoked.push(url) },
  })
  const render = file => uiNodes(SignatureVoiceDialog({
    open: true, allowFileUpload: true, initialMethod: 'upload', labels: {},
    pendingRecording: file ? { file } : null,
  })).find(n => n.type === 'audio')
  assert.equal(render(null), undefined)
  const audio = { removeAttribute(key) { delete this[key] }, load() { assert.equal(this.src, undefined) } }
  for (const name of ['one.wav', 'two.wav']) {
    const file = { name }
    const node = render(file)
    assert.equal(created.length, revoked.length)
    const cleanup = node.props.ref(audio)
    assert.equal(created.at(-1), file)
    const url = audio.src
    cleanup()
    assert.equal(revoked.at(-1), url)
    assert.equal(audio.src, undefined)
  }
  assert.deepEqual(revoked, ['blob:1', 'blob:2'])
})
