import assert from 'node:assert/strict'
import test from 'node:test'
import { hookHarness, uiNodes, uiText } from './helpers/preview-uiux-harness.mjs'

const component = 'components/personalize/product/HowItWorks.tsx'
const buttons = tree => uiNodes(tree).filter(n => n.type === 'button')
const steps = tree => buttons(tree).filter(n => 'aria-pressed' in n.props)
const selected = tree => steps(tree).findIndex(n => n.props['aria-pressed'])

test('the five steps preview before checkout and reserve recording for paid voice books', () => {
  const h = hookHarness(component, 'default')
  const tree = h.render()
  const journey = steps(tree)
  assert.equal(journey.length, 5)
  assert.deepEqual(journey.map(n => uiText(uiNodes(n).find(x => x.type === 'strong'))),
    ['Pick a story', 'Make it theirs', 'Preview for free', 'Choose & order', 'Read together'])
  assert.match(uiText(journey[2]), /before you pay/)
  assert.match(uiText(journey[3]), /PDF or hardcover/)
  assert.match(uiText(journey[4]), /PDF link and ship any printed books/)
  assert.doesNotMatch(journey.map(uiText).join(' '), /record|voice/i)
  const note = buttons(tree).find(n => 'aria-expanded' in n.props)
  assert.equal(note.props['aria-expanded'], false)
  assert.match(uiText(note), /Hardcover \+ Voice\? Add your recording after payment/)
  const details = tree => uiNodes(tree).find(n => n.props?.id === note.props['aria-controls'])
  assert.equal(details(tree).props.hidden, true)
  note.props.onClick()
  const expanded = h.render()
  const open = details(expanded)
  assert.equal(open.props.hidden, false)
  assert.match(uiText(open), /Open your order.*The PDF has no audio/)
  assert.equal(uiNodes(open).find(n => n.type === 'a').props.href, '#customize-signature-voice')
  buttons(expanded).find(n => n.props['aria-expanded']).props.onClick()
  assert.equal(details(h.render()).props.hidden, true)
  assert.ok(buttons(tree).every(n => n.props.type === 'button'))
  h.unmount()
})

test('auto advance is visible-only, respects motion preference and releases timers', () => {
  const media = () => ({
    matches:false,
    addEventListener(_,fn) { this.change = fn },
    removeEventListener() { delete this.change },
  })
  const portrait = media(), reduced = media()
  let observe, tick
  const document = { ...media(), hidden:false }
  const window = {
    ...media(), matchMedia:query => query.includes('reduced-motion') ? reduced : portrait,
    setInterval(fn, delay) { assert.equal(delay, 3200); assert.equal(tick, undefined); tick = fn; return 1 },
    clearInterval() { tick = undefined },
  }
  // Attach the section ref before the harness runs effects, as React does.
  const jsx = (type, props) => {
    if (type === 'section') props.ref.current = { dataset: {} }
    return typeof type === 'function' ? type(props) : { type, props }
  }
  const h = hookHarness(component, 'default', {
    stubs: { 'react/jsx-runtime': {jsx, jsxs:jsx, Fragment:'fragment'} },
    globals: {
      window, document, cancelAnimationFrame() {},
      IntersectionObserver: class {
        constructor(fn) { observe = visible => fn([{ isIntersecting: visible }]) }
        observe() {}
        disconnect() { observe = undefined }
      },
    },
  })
  h.render()
  assert.equal(tick, undefined)
  observe(true)
  h.render()
  tick()
  assert.equal(selected(h.render()), 1)
  steps(h.render())[2].props.onClick()
  assert.equal(selected(h.render()), 2)
  assert.equal(tick, undefined)
  buttons(h.render()).find(n => n.props['aria-label'] === 'Resume the journey').props.onClick()
  h.render()
  assert.equal(typeof tick, 'function')
  for (const source of [document, reduced]) {
    const key = source === reduced ? 'matches' : 'hidden'
    source[key] = true
    source.change()
    h.render()
    assert.equal(tick, undefined)
    source[key] = false
    source.change()
    h.render()
    assert.equal(typeof tick, 'function')
  }
  observe(false)
  h.render()
  assert.equal(tick, undefined)
  observe(true)
  h.render()
  assert.equal(typeof tick, 'function')
  h.unmount()
  assert.equal(tick, undefined)
  assert.equal(observe, undefined)
  assert.equal(reduced.change, undefined)
  assert.equal(portrait.change, undefined)
})
