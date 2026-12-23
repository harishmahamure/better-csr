import { createServer } from 'node:http'
import { once } from 'node:events'
import { test, expect } from 'playwright/test'
import { fixture } from '../tools/build.js'

const builds = new Map()
async function getFiles(mode) {
  if (!builds.has(mode)) builds.set(mode, (await fixture('example', mode)).files)
  return builds.get(mode)
}

async function listen(handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    port: server.address().port,
    origin: 'http://127.0.0.1:' + server.address().port,
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}

function serveStatic(res, files, rawUrl) {
  const pathname = new URL(rawUrl, 'http://127.0.0.1').pathname
  const path = pathname === '/' ? '/index.html' : pathname
  if (!files.has(path)) {
    res.writeHead(404)
    res.end()
    return
  }
  res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/html')
  res.end(files.get(path))
}

test('throttled chunked response maintains single handoff and recovers from mid-stream abort', async ({
  context,
  browserName,
}) => {
  for (const mode of ['off', 'explicit']) {
    const files = await getFiles(mode)
    let calls = 0
    const server = await listen((req, res) => {
      if (req.url === '/api/catalog.json') {
        const n = ++calls
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        })
        if (n === 1) {
          res.write('{"title":')
          setTimeout(() => res.destroy(), 80)
          return
        }
        const payload = '{"title":"Streamed ' + n + '"}'
        const parts = [payload.slice(0, 10), payload.slice(10, 20), payload.slice(20)]
        parts.forEach((chunk, index) => {
          setTimeout(() => {
            res.write(chunk)
            if (index === parts.length - 1) res.end()
          }, index * 100)
        })
        return
      }
      serveStatic(res, files, req.url)
    })
    const page = await context.newPage()
    try {
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.addInitScript(() => {
        window.__BETTER_CSR_DIAGNOSTICS__ = true
      })
      if (browserName === 'chromium') {
        const client = await context.newCDPSession(page)
        await client.send('Network.emulateNetworkConditions', {
          offline: false,
          latency: 150,
          downloadThroughput: (500 * 1024) / 8,
          uploadThroughput: (500 * 1024) / 8,
        })
      }
      await page.goto(server.origin)
      await expect(page.locator('main')).toHaveText('Catalog unavailable')
      expect(calls).toBe(1)
      await page.locator('button').click()
      await expect(page.locator('main')).toHaveText('Streamed 2')
      expect(calls).toBe(2)
      const adopted = await page.evaluate(
        () =>
          performance.getEntriesByType('mark').filter((m) => m.name.endsWith('.adopted')).length,
      )
      expect(adopted).toBe(mode === 'explicit' ? 1 : 0)
      expect(errors).toEqual([])
    } finally {
      await page.close()
      server.close()
    }
  }
})

test('top-level site cache partitioning isolates 127.0.0.1 and localhost', async ({
  browser,
  browserName,
}) => {
  const results = {}
  for (const mode of ['off', 'explicit']) {
    const files = await getFiles(mode)
    let calls = 0
    const server = await listen((req, res) => {
      if (req.url === '/api/catalog.json') {
        const n = ++calls
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=600',
        })
        res.end(JSON.stringify({ title: 'Site ' + n }))
        return
      }
      serveStatic(res, files, req.url)
    })
    const context = await browser.newContext()
    try {
      const first = await context.newPage()
      await first.goto('http://127.0.0.1:' + server.port + '/')
      await expect(first.locator('main')).toHaveText('Site 1')
      expect(calls).toBe(1)

      const other = await context.newPage()
      await other.goto('http://localhost:' + server.port + '/')
      await expect(other.locator('main')).toHaveText('Site 2')
      expect(calls).toBe(2)

      const sameSite = await context.newPage()
      await sameSite.goto('http://127.0.0.1:' + server.port + '/')
      // Playwright Linux WebKit isolates HTTP caches per page, so assert parity with off.
      if (browserName === 'webkit') {
        await expect(sameSite.locator('main')).toHaveText(/^Site [13]$/)
        results[mode] = {
          sameSiteText: await sameSite.locator('main').textContent(),
          calls,
        }
      } else {
        await expect(sameSite.locator('main')).toHaveText('Site 1')
        expect(calls).toBe(2)
        results[mode] = { calls }
      }
    } finally {
      await context.close()
      server.close()
    }
  }
  expect(results.explicit).toEqual(results.off)
})

test('cache-bypass reload and ETag revalidation establish fresh ownership', async ({
  context,
  browserName,
}) => {
  for (const mode of ['off', 'explicit']) {
    const files = await getFiles(mode)
    let calls = 0
    const server = await listen((req, res) => {
      if (req.url === '/api/catalog.json') {
        const n = ++calls
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=600',
          ETag: '"v' + n + '"',
        })
        res.end(JSON.stringify({ title: 'Catalog ' + n }))
        return
      }
      serveStatic(res, files, req.url)
    })
    const page = await context.newPage()
    try {
      await page.addInitScript(() => {
        window.__BETTER_CSR_DIAGNOSTICS__ = true
      })
      await page.goto(server.origin)
      await expect(page.locator('main')).toHaveText('Catalog 1')
      expect(calls).toBe(1)

      if (browserName === 'chromium') {
        const client = await context.newCDPSession(page)
        await client.send('Page.reload', { ignoreCache: true })
        await expect(page.locator('main')).toHaveText('Catalog 2')
        expect(calls).toBe(2)
      } else {
        await page.reload()
        await expect(page.locator('main')).toHaveText(/Catalog [12]/)
      }
      const globals = await page.evaluate(() =>
        Object.keys(window).filter((key) => key.startsWith('__better_csr_')),
      )
      expect(globals).toEqual([])
      const adopted = await page.evaluate(
        () =>
          performance.getEntriesByType('mark').filter((m) => m.name.endsWith('.adopted')).length,
      )
      expect(adopted).toBe(mode === 'explicit' ? 1 : 0)
    } finally {
      await page.close()
      server.close()
    }
  }
})

test('duplicate tab via window.open owns independent lifecycle', async ({ context }) => {
  const files = await getFiles('explicit')
  let calls = 0
  const server = await listen((req, res) => {
    if (req.url === '/api/catalog.json') {
      const n = ++calls
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      })
      res.end(JSON.stringify({ title: 'Tab ' + n }))
      return
    }
    serveStatic(res, files, req.url)
  })
  const page = await context.newPage()
  try {
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(server.origin)
    await expect(page.locator('main')).toHaveText('Tab 1')

    const [popup] = await Promise.all([
      context.waitForEvent('page'),
      page.evaluate(() => {
        const link = document.createElement('a')
        link.href = '/'
        link.target = '_blank'
        link.rel = 'noopener'
        document.body.appendChild(link)
        link.click()
      }),
    ])
    try {
      popup.on('pageerror', (error) => errors.push(error.message))
      await expect(popup.locator('main')).toHaveText('Tab 2')
      await expect(page.locator('main')).toHaveText('Tab 1')
      expect(calls).toBe(2)
      for (const tab of [page, popup]) {
        const globals = await tab.evaluate(() =>
          Object.keys(window).filter((key) => key.startsWith('__better_csr_')),
        )
        expect(globals).toEqual([])
      }
      expect(errors).toEqual([])
    } finally {
      await popup.close()
    }
  } finally {
    await page.close()
    server.close()
  }
})
