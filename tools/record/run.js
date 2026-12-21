import { build } from 'vite'
import { endpoint, serveUsers } from '../../react-example/users.js'
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { resolve } from 'node:path'

const apiDelay = 1000
const network = {
  offline: false,
  latency: 150,
  downloadThroughput: 1600000 / 8,
  uploadThroughput: 750000 / 8,
  connectionType: 'cellular4g',
}
const outputBase = 'artifacts/better-csr-slow-4g'
const root = resolve('react-example')
const dashboardHTML = readFileSync(new URL('./dashboard.html', import.meta.url), 'utf8')
const origins = [],
  servers = [],
  calls = Array(2).fill(0),
  trials = [],
  errors = []
const size = { width: 1440, height: 980 }
mkdirSync('artifacts', { recursive: true })
let browser
try {
  for (const [i, enabled] of [false, true].entries()) {
    const { output } = await build({
      root,
      mode: enabled ? 'production' : 'baseline',
      logLevel: 'silent',
      build: { write: false },
    })
    const html = output
      .find((o) => o.fileName === 'index.html')
      .source.replace('</aside>', '</aside><script>performance.mark("html-loader")</script>')
    assert.equal(html.includes('id="directory-intro"'), enabled)
    assert.equal(html.includes('data-aq-critical'), enabled)
    // Compress once so serving one bundle cannot block the other frame's API.
    const scripts = new Map(
      output
        .filter((o) => o.type === 'chunk')
        .map((o) => ['/' + o.fileName, gzipSync('performance.mark("entry");' + o.code)]),
    )
    const server = createServer(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      if (req.url === '/')
        return res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' }).end(html)
      if (req.url === '/api/users.json') {
        calls[i]++
        return serveUsers(res, apiDelay)
      }
      const css = output.find((o) => o.fileName.endsWith('.css') && '/' + o.fileName === req.url)
      if (css) return res.writeHead(200, { 'Content-Type': 'text/css' }).end(css.source)
      const js = scripts.get(req.url)
      if (!js) return res.writeHead(404).end()
      res
        .writeHead(200, {
          'Content-Type': 'text/javascript',
          'Content-Encoding': 'gzip',
        })
        .end(js)
    })
    servers.push(server)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    origins[i] = 'http://127.0.0.1:' + server.address().port + '/'
  }
  browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? undefined : 'chrome',
  })
  const context = await browser.newContext({
    viewport: size,
    recordVideo: { dir: 'artifacts', size },
  })
  await context.addInitScript(() => {
    window.__BETTER_CSR_DIAGNOSTICS__ = true
    const observer = new MutationObserver(() => {
      for (const [name, selector] of Object.entries({
        commit: 'main > div',
        'react-loader': 'main .welcome',
        ready: 'main section a',
      })) {
        if (document.querySelector(selector) && !performance.getEntriesByName(name).length)
          performance.mark(name)
      }
      if (performance.getEntriesByName('ready').length) observer.disconnect()
    })
    observer.observe(document, { subtree: true, childList: true })
  })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  await cdp.send('Network.emulateNetworkConditions', network)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.setContent(dashboardHTML)
  await sleep(3200)
  for (let n = 1; n <= 5; n++) {
    const arrivals = origins.map((url) =>
      page.waitForEvent('framenavigated', (frame) => frame.url() === url),
    )
    await page.evaluate(
      ({ origins, n }) => {
        document.getElementById('result').textContent =
          'Run ' +
          n +
          ' / 5     ·     Live requests     ·     Times measured from each page navigation'
        const frames = document.querySelectorAll('iframe')
        for (const i of n % 2 ? [0, 1] : [1, 0]) {
          const frame = frames[i]
          frame.nextSibling.textContent = 'Loading…'
          frame.src = origins[i]
        }
      },
      { origins, n },
    )
    const frames = await Promise.all(arrivals)
    await frames[1].locator('#directory-intro').waitFor({ state: 'visible' })
    if (n === 1 && apiDelay) await page.waitForTimeout(120)
    if (n === 1) await page.screenshot({ path: outputBase + '-loading.png' })
    const rows = await Promise.all(
      frames.map(async (frame) => {
        assert.ok(frame)

        await frame.waitForFunction(
          () => performance.getEntriesByName('ready').length,
          {},
          { timeout: 15000 },
        )
        return frame.evaluate(() => {
          const time = (name) => Math.round(performance.getEntriesByName(name)[0].startTime)
          const api = performance
            .getEntriesByType('resource')
            .filter((r) => r.name.endsWith('/api/users.json'))
          return {
            fcp: time('first-contentful-paint'),
            cssRequests: performance
              .getEntriesByType('resource')
              .filter((r) => r.name.endsWith('.css')).length,
            loader: !!document.querySelector('aside'),
            display: getComputedStyle(document.querySelector('section')).display,
            js: Math.round(
              performance.getEntriesByType('resource').find((r) => r.name.endsWith('.js'))
                .responseEnd,
            ),
            entry: time('entry'),
            loadingScreen: time(
              performance.getEntriesByName('html-loader').length ? 'html-loader' : 'react-loader',
            ),
            request: Math.round(api[0].startTime),
            commit: time('commit'),
            data: time('ready'),
            adopted: performance.getEntriesByType('mark').some((m) => m.name.endsWith('.adopted')),
            requests: api.length,
            duration: Math.round(api[0].duration),
            users: [...document.querySelectorAll('strong')].map((el) => el.textContent),
          }
        })
      }),
    )
    assert.deepEqual(errors, [])
    rows.forEach((r, i) => {
      r.afterJS = r.data - r.js
      r.afterMount = r.data - r.commit
      r.apiEnd = r.request + r.duration
      assert.ok(r.duration >= apiDelay - 2, 'API returned before the timer')
      assert.ok(i ? r.request <= r.entry : r.request >= r.js, 'Unexpected API order')
      assert.equal(r.cssRequests, 1 - i)
      assert.equal(r.loader, false)
      assert.equal(r.display, 'grid')
      assert.ok(i ? r.request <= r.commit : r.request >= r.entry)
      assert.ok(
        i
          ? r.loadingScreen < r.commit && r.loadingScreen <= r.entry && r.request <= r.entry
          : r.loadingScreen >= r.entry,
      )
      assert.ok(r.data >= r.commit && r.data >= r.loadingScreen)
      assert.equal(r.requests, 1)
      assert.equal(calls[i], n)
      assert.equal(r.adopted, Boolean(i % 2))
      assert.equal(r.users.length, 10)
      assert.deepEqual(r.users, rows[0].users)
    })
    trials.push(rows)
    console.log(
      'Run',
      n,
      'time to users (ms)',
      rows.map((r) => r.data),
    )
    await page.evaluate((rows) => {
      document.querySelectorAll('iframe').forEach((f, i) => window.statusFor(f, rows[i]))
      document.getElementById('result').textContent =
        'React reuses the early response instead of sending a second request.'
    }, rows)
    await sleep(1400)
  }
  const medians = origins.map((_, i) =>
    Object.fromEntries(
      [
        'fcp',
        'js',
        'entry',
        'request',
        'commit',
        'loadingScreen',
        'duration',
        'data',
        'afterJS',
        'afterMount',
        'apiEnd',
      ].map((k) => [k, trials.map((rows) => rows[i][k]).sort((a, b) => a - b)[2]]),
    ),
  )
  writeFileSync(
    outputBase + '.json',
    JSON.stringify(
      {
        browser: browser.version(),
        entryDelay: 0,
        apiMinimumMs: apiDelay,
        networkThrottling: network,
        endpoint,
        order: ['React off', 'React on'],
        units: 'ms',
        medians,
        trials,
      },
      null,
      2,
    ),
  )
  await page.evaluate((rows) => {
    document.querySelector('h1').textContent = 'Median timings across five runs'
    document.querySelectorAll('iframe').forEach((f, i) => window.statusFor(f, rows[i]))
    const diff = rows[0].data - rows[1].data
    document.getElementById('result').textContent =
      'Users in DOM · ' +
      (diff === 0
        ? 'Same median time'
        : Math.abs(diff) + ' ms ' + (diff > 0 ? 'earlier' : 'later') + ' with Better CSR') +
      ' · One request per page'
  }, medians)
  await page.screenshot({ path: outputBase + '-summary.png' })
  await sleep(5000)
  const video = page.video()
  await context.close()
  // Independent verification outside the timed runs. No React or external CSS.
  const probe = await browser.newPage({
    viewport: { width: 650, height: 435 },
  })
  await probe.route('**/*.js', (route) => route.abort())
  await probe.route('**/*.css', (route) => route.abort())
  const request = probe.waitForRequest('**/api/users.json')
  await probe.goto(origins[1])
  await request
  assert.ok(await probe.locator('#directory-intro span').isVisible())
  assert.equal(await probe.locator('main h1').count(), 0)
  await probe.close()
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-y',
    '-i',
    await video.path(),
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    outputBase + '.mp4',
  ])
  await video.delete()
} finally {
  await browser?.close()
  for (const server of servers) server.close()
}
