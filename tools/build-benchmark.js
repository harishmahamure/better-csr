import { build, version } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import { modes, order, seeded, summarize } from './stats.js'
import betterCSR from '../vite.js'

const variants = ['traditional', ...modes]
const random = seeded(20261221)
const report = {
  metric: 'Vite production build, in memory, ms',
  node: process.version,
  vite: version,
  platform: process.platform,
  arch: process.arch,
  seed: 20261221,
  fixtures: {},
}
for (const root of ['example', 'services']) {
  async function measure(mode) {
    const options = {
      root,
      logLevel: 'silent',
      configFile: false,
      build: { write: false },
      plugins:
        mode === 'traditional'
          ? []
          : [
              betterCSR({
                mode,
                strict: true,
                approve: { entry: 'main.js', route: '/', publicRead: true },
              }),
            ],
    }
    const start = performance.now()
    await build(options)
    return performance.now() - start
  }
  for (const mode of variants) await measure(mode)
  const pairs = []
  for (let i = 0; i < 30; i++) {
    const row = {}
    for (const mode of order(random, variants)) row[mode] = await measure(mode)
    pairs.push(row)
  }
  report.fixtures[root] = { ...summarize(pairs, variants), pairs }
  console.log(root, report.fixtures[root].byMode)
}
mkdirSync('artifacts', { recursive: true })
writeFileSync('artifacts/build-benchmark.json', JSON.stringify(report, null, 2) + '\n')
