import { admission } from './admission.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fixture } from './build.js'
import assert from 'node:assert/strict'

const report = []
for (const root of ['example', 'services']) {
  const baseline = await fixture(root, 'off')
  const analysis = await fixture(root, 'analyze')
  const enabled = await fixture(root, 'explicit')
  assert.deepEqual(analysis.files, baseline.files)
  assert.equal(enabled.report.operations.filter((op) => op.decision === 'selected').length, 1)
  for (const { report: row } of [baseline, analysis, enabled]) {
    report.push({ ...row, delta: row.gzip - baseline.report.gzip })
  }
}
console.log(JSON.stringify(report, null, 2))

const scale = []
for (const marked of [1, 5, 10, 50, 100]) scale.push(await admission(marked, 8))
mkdirSync('artifacts', { recursive: true })
writeFileSync(
  'artifacts/admission.json',
  JSON.stringify({ node: process.version, scale }, null, 2) + '\n',
)
