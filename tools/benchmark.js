import { chromium, firefox, webkit } from 'playwright'
import { setTimeout as sleep } from 'node:timers/promises'
import { mkdirSync, writeFileSync } from 'node:fs'
import { modes, order, seeded, summarize, distribution } from './stats.js'
import { fixture } from './build.js'

const variants = [...modes, 'traditional', 'entry', 'inline', 'preload']
const representative = process.env.REPRESENTATIVE === '1'
const engine = process.env.ENGINE ?? 'chromium'
const count = Number(process.env.TRIALS ?? 30)
if (!Number.isSafeInteger(count) || count < 1) throw new Error('Invalid trial count')
const browser = await { chromium, firefox, webkit }[engine].launch()
async function trial(files, delay, skip, mode) {
  const page = await browser.newPage()
  try {
    let calls = 0
    await page.addInitScript(() => {
      window.__BETTER_CSR_DIAGNOSTICS__ = true
      window.measurements = { cls: null, lcpMs: null }
      if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
        window.measurements.longTasks = 0
        new PerformanceObserver((list) => {
          window.measurements.longTasks += list.getEntries().length
        }).observe({ type: 'longtask', buffered: true })
      }
      if (PerformanceObserver.supportedEntryTypes.includes('layout-shift')) {
        window.measurements.cls = 0
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries())
            if (!entry.hadRecentInput) window.measurements.cls += entry.value
        }).observe({ type: 'layout-shift', buffered: true })
      }
      if (PerformanceObserver.supportedEntryTypes.includes('largest-contentful-paint')) {
        new PerformanceObserver((list) => {
          window.measurements.lcpMs = list.getEntries().at(-1).startTime
        }).observe({ type: 'largest-contentful-paint', buffered: true })
      }
    })
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== 'https://fixture.test') return route.abort()
      if (url.pathname === '/api/catalog.json') {
        calls++
        await sleep(delay)
        return route.fulfill({ json: { title: 'Summer catalog' } })
      }
      const path = url.pathname === '/' ? '/index.html' : url.pathname
      if (!files.has(path)) return route.abort()
      if (path.startsWith('/assets/index-')) await sleep(200)
      return route.fulfill({
        contentType: path.endsWith('.js') ? 'text/javascript' : 'text/html',
        body: files.get(path),
      })
    })
    await page.goto('https://fixture.test/' + (skip ? '?skip' : ''))
    const timing = await page.evaluate(async () => {
      for (;;) {
        await new Promise(requestAnimationFrame)
        if (
          document.querySelector('main').textContent === 'Summer catalog' &&
          document.querySelector('button').onclick
        )
          break
        if (performance.now() > 5000) throw new Error('Fixture never ready')
      }
      await new Promise(requestAnimationFrame)
      const readyMs = performance.now()
      await new Promise((resolve) => setTimeout(resolve, 150))
      const resources = performance.getEntriesByType('resource')
      return {
        readyMs,
        fcpMs: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
        transferBytes: resources
          .concat(performance.getEntriesByType('navigation'))
          .reduce((sum, r) => sum + r.transferSize, 0),
        responseEndMs:
          resources.find((r) => r.name.endsWith('/api/catalog.json'))?.responseEnd ?? null,
        heapBytes: performance.memory?.usedJSHeapSize ?? null,
        ...window.measurements,
        ttfbMs: performance.getEntriesByType('navigation')[0]?.responseStart ?? null,
        adopted: performance.getEntriesByType('mark').some((e) => e.name.endsWith('.adopted')),
        dispatchMs:
          performance.getEntriesByType('resource').find((e) => e.name.endsWith('/api/catalog.json'))
            ?.startTime ?? null,
      }
    })
    if (!calls || (calls !== 1 && mode !== 'preload'))
      throw new Error('Unexpected request count ' + calls)
    return { ...timing, calls }
  } finally {
    await page.close()
  }
}

const random = seeded(20261221)
const report = { engine, version: browser.version(), seed: 20261221, entryDelayMs: 200, runs: [] }
try {
  for (const root of ['example', 'services']) {
    if (representative && root !== 'example') continue
    const builds = new Map()
    for (const mode of variants) builds.set(mode, await fixture(root, mode))
    for (const [delay, skip] of [
      [10, false],
      [350, false],
      [350, true],
    ]) {
      if (representative && (delay !== 350 || skip)) continue
      const pairs = []
      const samples = []
      for (let pair = 0; pair < count; pair++) {
        const row = {}
        for (const mode of order(random, variants)) {
          const { files, report: build } = builds.get(mode)
          const result = await trial(files, delay, skip, mode)
          if (result.adopted !== (mode === 'explicit' && !skip))
            throw new Error('Unexpected ownership')
          row[mode] = result.readyMs
          const sample = { engine, root, delay, skip, mode, pair, gzip: build.gzip, ...result }
          samples.push(sample)
          console.log(JSON.stringify(sample))
        }
        pairs.push(row)
      }
      const summary = { engine, root, delay, skip, ...summarize(pairs, variants) }
      console.log(JSON.stringify(summary))
      const metrics = {}
      for (const metric of [
        'dispatchMs',
        'responseEndMs',
        'readyMs',
        'fcpMs',
        'lcpMs',
        'cls',
        'transferBytes',
        'calls',
        'longTasks',
        'heapBytes',
      ]) {
        metrics[metric] = {}
        for (const mode of variants) {
          const values = samples.filter((s) => s.mode === mode).map((s) => s[metric])
          if (values.every(Number.isFinite)) metrics[metric][mode] = distribution(values)
        }
      }
      report.runs.push({ ...summary, metrics, samples })
      mkdirSync('artifacts', { recursive: true })
      writeFileSync(
        'artifacts/benchmark-' + engine + (representative ? '-representative' : '') + '.json',
        JSON.stringify(report, null, 2) + '\n',
      )
    }
  }
} finally {
  await browser.close()
}
