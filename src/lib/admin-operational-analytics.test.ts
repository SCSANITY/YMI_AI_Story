import assert from 'node:assert/strict'
import test from 'node:test'
import { bucketSize, hkt, reportingStart } from './admin-operational-analytics'

test('today changes at Hong Kong midnight even while the UTC date stays the same', () => {
  assert.equal(reportingStart(1, new Date('2026-12-08T15:59:59Z')).toISOString(), '2026-12-07T16:00:00.000Z')
  assert.equal(reportingStart(1, new Date('2026-12-08T16:00:00Z')).toISOString(), '2026-12-08T16:00:00.000Z')
  assert.equal(hkt('2026-12-08T16:00:00Z', false), '9 Dec')
})

test('week and month charts include today and use exactly one bucket per calendar date', () => {
  const end = new Date('2026-01-01T15:59:59.999Z')
  for (const days of [1, 7, 30] as const) {
    const start = reportingStart(days, end)
    const slots = Math.floor((end.getTime() - start.getTime()) / bucketSize(days)) + 1
    assert.equal(slots, days === 1 ? 8 : days)
    assert.equal(start.getUTCHours(), 16)
  }
})
