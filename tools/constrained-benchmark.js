import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { fixture } from './build.js'
import { distribution, order, seeded, summarize } from './stats.js'

const count = Number(process.env.TRIALS ?? 30)
if (!Number.isSafeInteger(count) || count < 1) throw new Error('Invalid trial count')

const variants = ['off', 'explicit']
const builds = new Map()
for (const mode of variants) builds.set(mode, await fixture('example', mode))

const browser = await chromium.launch()
const random = seeded(20261223)

async function trial(files, mode) {
  let calls = 0
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/api/catalog.json') {
      calls++
      await sleep(150)
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      })
      return res.end(JSON.stringify({ title: 'Summer catalog' }))
    }
    const path = url.pathname === '/' ? '/index.html' : url.pathname
    if (!files.has(path)) {
      res.writeHead(404)
      return res.end()
    }
    if (path.startsWith('/assets/index-')) await sleep(200)
    res.writeHead(200, {
      'Content-Type': path.endsWith('.js') ? 'text/javascript' : 'text/html',
      'Cache-Control': 'no-store',
    })
    res.end(files.get(path))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const context = await browser.newContext()
  const page = await context.newPage()
  try {
    const client = await context.newCDPSession(page)
    await client.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    await client.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    })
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
          for (const entry of list.getEntries()) {
            if (!entry.hadRecentInput) window.measurements.cls += entry.value
          }
        }).observe({ type: 'layout-shift', buffered: true })
      }
      if (PerformanceObserver.supportedEntryTypes.includes('largest-contentful-paint')) {
        new PerformanceObserver((list) => {
          window.measurements.lcpMs = list.getEntries().at(-1).startTime
        }).observe({ type: 'largest-contentful-paint', buffered: true })
      }
    })
    await page.goto(origin)
    const timing = await page.evaluate(async () => {
      for (;;) {
        await new Promise(requestAnimationFrame)
        if (
          document.querySelector('main')?.textContent === 'Summer catalog' &&
          document.querySelector('button')?.onclick
        )
          break
        if (performance.now() > 15000) throw new Error('Constrained fixture never ready')
      }
      await new Promise(requestAnimationFrame)
      const readyMs = performance.now()
      await new Promise((resolve) => setTimeout(resolve, 150))
      const resources = performance.getEntriesByType('resource')
      const api = resources.find((entry) => entry.name.endsWith('/api/catalog.json'))
      return {
        readyMs,
        fcpMs: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
        transferBytes: resources
          .concat(performance.getEntriesByType('navigation'))
          .reduce((sum, entry) => sum + entry.transferSize, 0),
        responseEndMs: api?.responseEnd ?? null,
        dispatchMs: api?.startTime ?? null,
        heapBytes: performance.memory?.usedJSHeapSize ?? null,
        ...window.measurements,
        adopted: performance
          .getEntriesByType('mark')
          .some((entry) => entry.name.endsWith('.adopted')),
      }
    })
    assert.equal(calls, 1)
    assert.equal(timing.adopted, mode === 'explicit')
    return { ...timing, calls }
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
  }
}

try {
  const pairs = []
  const samples = []
  for (let pair = 0; pair < count; pair++) {
    const row = {}
    for (const mode of order(random, variants)) {
      const { files, report: build } = builds.get(mode)
      const result = await trial(files, mode)
      row[mode] = result.readyMs
      const sample = { mode, pair, gzip: build.gzip, ...result }
      samples.push(sample)
      console.log(JSON.stringify(sample))
    }
    pairs.push(row)
  }
  const summary = summarize(pairs, variants)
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
  const report = {
    engine: 'chromium',
    version: browser.version(),
    seed: 20261223,
    profile: {
      cpuThrottleRate: 4,
      latencyMs: 150,
      downloadBytesPerSec: (1.6 * 1024 * 1024) / 8,
      uploadBytesPerSec: (750 * 1024) / 8,
      entryDelayMs: 200,
      apiDelayMs: 150,
    },
    ...summary,
    metrics,
    samples,
  }
  mkdirSync('artifacts', { recursive: true })
  writeFileSync('artifacts/benchmark-constrained.json', JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify({ ...summary, metrics }))
  assert.ok(samples.every((s) => s.mode !== 'explicit' || (s.calls === 1 && s.adopted)))
  assert.ok(metrics.cls.explicit.p75 - metrics.cls.off.p75 <= 0.01)
  assert.ok(
    metrics.lcpMs.explicit.p75 - metrics.lcpMs.off.p75 <=
      Math.max(50, metrics.lcpMs.off.p75 * 0.05),
  )
  assert.ok(metrics.dispatchMs.explicit.p75 < metrics.dispatchMs.off.p75)
  assert.ok(metrics.readyMs.explicit.p75 < metrics.readyMs.off.p75)
} finally {
  await browser.close()
}
