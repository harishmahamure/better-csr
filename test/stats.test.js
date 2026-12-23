import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize, order, seeded, modes } from '../tools/stats.js'

test('paired benchmark includes both controls and preserves unfavorable results', () => {
  const report = summarize([1, 2, 3, 4].map((n) => ({ off: 2 * n, analyze: n, explicit: 3 * n })))
  assert.deepEqual(report.byMode.explicit, { p50: 6, p75: 9, variance: 11.25 })
  assert.equal(report.comparisons.off.reductionPercent, -50)
  assert.deepEqual(report.comparisons.analyze.paired95PercentInterval, [-200, -200])
  assert.throws(() => summarize([{ off: 1, explicit: 2 }]))
})
test('seeded order includes all three variants once', () => {
  const a = seeded(123),
    b = seeded(123)
  for (let i = 0; i < 30; i++) {
    const group = order(a)
    assert.deepEqual(group, order(b))
    assert.deepEqual(group.sort(), modes.slice().sort())
  }
})
