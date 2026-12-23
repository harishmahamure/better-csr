import { createServer } from 'node:http'
import { once } from 'node:events'
import { test, expect } from 'playwright/test'
import { fixture } from '../tools/build.js'
test.use({ launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] } })

let files
test.beforeAll(async () => {
  files = (await fixture('example', 'explicit')).files
})

for (const scenario of [
  'downloaded',
  'rejected',
  'hidden',
  'offline-at-start',
  'frozen',
  'disabled',
  'history',
]) {
  test('before handoff • ' + scenario, async ({ page }) => {
    const calls = [],
      errors = []
    const gate = Promise.withResolvers()
    page.on('pageerror', (err) => errors.push(err.message))
    await page.addInitScript((s) => {
      window.__BETTER_CSR_DIAGNOSTICS__ = true
      window.online = s !== 'offline-at-start'
      window.background = s === 'hidden'
      Object.defineProperty(navigator, 'onLine', { get: () => window.online })
      Object.defineProperty(document, 'hidden', { get: () => window.background })
    }, scenario)
    await page.route('**/*', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/catalog.json') {
        calls.push(route.request().method())
        if (scenario === 'rejected' && calls.length === 1)
          return route.abort('internetdisconnected')
        return route.fulfill({ json: { title: 'Read ' + calls.length } })
      }
      if (path === '/')
        return route.fulfill({ contentType: 'text/html', body: files.get('/index.html') })
      if (files.has(path)) {
        await gate.promise
        return route.fulfill({ contentType: 'text/javascript', body: files.get(path) })
      }
      return route.fulfill({ status: 204 })
    })
    const skipped = ['offline-at-start', 'hidden'].includes(scenario)
    let revoked = ['frozen', 'disabled'].includes(scenario)
    try {
      await page.goto('https://fixture.test/', { waitUntil: 'commit' })
      await page.waitForFunction(() => document.readyState !== 'loading')
      if (skipped) {
        expect(calls).toEqual([])
        await page.evaluate(() => {
          window.online = true
          window.background = false
          document.dispatchEvent(new Event('visibilitychange'))
        })
      } else {
        await page.waitForFunction(
          (suffix) => performance.getEntriesByType('mark').some((m) => m.name.endsWith(suffix)),
          scenario === 'rejected' ? '.rejected' : '.fulfilled',
        )
        expect(calls).toEqual(['GET'])
        if (scenario === 'history') {
          revoked = await page.evaluate(() => {
            const supports = typeof window.navigation?.addEventListener === 'function'
            history.pushState({}, '', '/other')
            history.replaceState({}, '', '/')
            return supports
          })
        } else if (scenario === 'frozen')
          await page.evaluate(() => {
            document.dispatchEvent(new Event('freeze'))
            document.dispatchEvent(new Event('resume'))
          })
        else if (scenario === 'disabled')
          await page.evaluate(() => dispatchEvent(new Event('better-csr:disable')))
        else
          await page.evaluate(() => {
            window.online = false
          })
      }
    } finally {
      gate.resolve()
    }
    await expect(page.locator('main')).toHaveText(
      scenario === 'rejected' ? 'Catalog unavailable' : revoked ? 'Read 2' : 'Read 1',
    )
    expect(calls).toEqual(revoked ? ['GET', 'GET'] : ['GET'])
    const marks = await page.evaluate(() =>
      performance.getEntriesByType('mark').map((m) => m.name.split('.').pop()),
    )
    expect(marks.filter((m) => m === 'adopted')).toHaveLength(skipped || revoked ? 0 : 1)
    expect(marks.filter((m) => m === 'revoked')).toHaveLength(revoked ? 1 : 0)
    expect(errors).toEqual([])
  })
}

test.describe('real history', () => {
  test('back and forward traversal preserve a restored page or initialize a fresh one once', async ({
    page,
  }, testInfo) => {
    let api = 0
    const server = createServer((req, res) => {
      res.setHeader('Cache-Control', 'no-cache')
      if (req.url === '/next') {
        res.setHeader('Content-Type', 'text/html')
        return res.end('<h1>Next</h1>')
      }
      if (req.url === '/api/catalog.json') {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Type', 'application/json')
        return res.end(JSON.stringify({ title: 'Result ' + ++api }))
      }
      const path = req.url === '/' ? '/index.html' : req.url
      if (!files.has(path)) {
        res.writeHead(404)
        return res.end()
      }
      res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/html')
      res.end(files.get(path))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const origin = 'http://127.0.0.1:' + server.address().port
      await page.addInitScript(() => {
        window.visit = Math.random()
        window.shown = []
        addEventListener('pageshow', (event) => window.shown.push(event.persisted))
      })
      await page.goto(origin)
      await expect(page.locator('main')).toHaveText('Result 1')
      const previous = await page.evaluate(() => window.visit)
      await page.goto(origin + '/next')
      await page.goBack({ waitUntil: 'commit' })
      await page.waitForFunction(
        (previous) =>
          location.pathname === '/' &&
          window.shown?.length &&
          (window.visit !== previous || window.shown.at(-1) === true),
        previous,
      )
      const restored = await page.evaluate(() => window.shown.at(-1))
      testInfo.annotations.push({ type: 'pageshow.persisted', description: String(restored) })
      console.log(testInfo.project.name, 'pageshow.persisted', restored)
      await expect(page.locator('main')).toHaveText(restored ? 'Result 1' : 'Result 2')
      expect(api).toBe(restored ? 1 : 2)
      expect(
        await page.evaluate(() =>
          Object.keys(window).filter((key) => key.startsWith('__better_csr_')),
        ),
      ).toEqual([])
      await page.goForward({ waitUntil: 'commit' })
      await expect(page.locator('h1')).toHaveText('Next')
      expect(api).toBe(restored ? 1 : 2)
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
})

test('native HTTP freshness, slow response and isolated browser caches', async ({
  browser,
  browserName,
}) => {
  const results = {}
  for (const mode of ['off', 'explicit']) {
    const modeFiles = mode === 'explicit' ? files : (await fixture('example', 'off')).files
    let calls = 0
    const server = createServer((req, res) => {
      if (req.url === '/api/catalog.json') {
        const title = 'Catalog ' + ++calls
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=600',
        })
        res.write('{"title":')
        setTimeout(() => res.end(JSON.stringify(title) + '}'), 150)
        return
      }
      const path = req.url === '/' ? '/index.html' : req.url
      if (!modeFiles.has(path)) {
        res.writeHead(404)
        res.end()
        return
      }
      res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/html')
      res.end(modeFiles.get(path))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    results[mode] = []
    try {
      const url = 'http://127.0.0.1:' + server.address().port
      for (const number of [1, 2]) {
        const context = await browser.newContext()
        try {
          const previousCalls = calls
          const page = await context.newPage()
          await page.goto(url)
          await expect(page.locator('main')).toHaveText(/^Catalog \d+$/)
          expect(calls).toBeGreaterThan(previousCalls)
          const pageText = await page.locator('main').textContent()

          const tab = await context.newPage()
          await tab.goto(url)
          // Playwright Linux WebKit isolates HTTP caches per page, so assert parity with off.
          if (browserName === 'webkit') {
            await expect(tab.locator('main')).toHaveText(/^Catalog \d+$/)
            results[mode].push({
              pageText,
              tabText: await tab.locator('main').textContent(),
              calls,
            })
          } else {
            await expect(page.locator('main')).toHaveText('Catalog ' + number)
            await expect(tab.locator('main')).toHaveText('Catalog ' + number)
            expect(calls).toBe(number)
            results[mode].push({ pageText, tabText: 'Catalog ' + number, calls })
          }
        } finally {
          await context.close()
        }
      }
    } finally {
      server.closeAllConnections()
      server.close()
    }
  }
  expect(results.explicit).toEqual(results.off)
})
