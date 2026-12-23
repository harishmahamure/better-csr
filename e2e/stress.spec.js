import { createServer } from 'node:http'
import { once } from 'node:events'
import { test, expect } from 'playwright/test'
import { build } from 'vite'
import { fixture } from '../tools/build.js'

test.setTimeout(60000)

test('long browser session survives 50 sequential navigations with bounded memory', async ({
  page,
  browserName,
}) => {
  const { files } = await fixture('example', 'explicit')
  let calls = 0
  const server = createServer((req, res) => {
    if (req.url === '/api/catalog.json') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      })
      res.end(JSON.stringify({ title: 'Visit ' + ++calls }))
      return
    }
    const path = req.url === '/' ? '/index.html' : req.url
    if (!files.has(path)) {
      res.writeHead(404)
      res.end()
      return
    }
    res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/html')
    res.end(files.get(path))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const origin = 'http://127.0.0.1:' + server.address().port
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript(() => {
      window.rejections = []
      window.addEventListener('unhandledrejection', (event) =>
        window.rejections.push(String(event.reason)),
      )
    })
    let startHeap = null
    let endHeap = null
    for (let i = 1; i <= 50; i++) {
      if (i === 1) await page.goto(origin)
      else await page.reload()
      await expect(page.locator('main')).toHaveText('Visit ' + i)
      if (browserName === 'chromium' && i === 1) {
        startHeap = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null)
      }
      if (i === 50) {
        expect(await page.evaluate(() => window.rejections)).toEqual([])
        const globals = await page.evaluate(() =>
          Object.keys(window).filter((key) => key.startsWith('__better_csr_')),
        )
        expect(globals).toEqual([])
        if (browserName === 'chromium') {
          endHeap = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null)
        }
      }
    }
    expect(calls).toBe(50)
    expect(errors).toEqual([])
    if (startHeap !== null && endHeap !== null) {
      expect(endHeap - startHeap).toBeLessThan(50 * 1024 * 1024)
    }
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('React sharing survives 30 mount/unmount cycles cleanly', async ({ page }) => {
  const { output } = await build({
    root: 'react-sharing',
    configFile: false,
    logLevel: 'silent',
    build: { write: false },
  })
  const files = new Map(output.map((file) => ['/' + file.fileName, file.code ?? file.source]))
  const errors = []
  let calls = 0
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    window.rejections = []
    window.addEventListener('unhandledrejection', (event) =>
      window.rejections.push(String(event.reason)),
    )
  })
  await page.route('**/*', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/catalog.json') {
      const n = ++calls
      if (n % 3 === 0) await new Promise((resolve) => setTimeout(resolve, 15))
      return route.fulfill({ json: { title: 'Summary ' + n, description: 'Details ' + n } })
    }
    if (path === '/')
      return route.fulfill({ contentType: 'text/html', body: files.get('/index.html') })
    if (files.has(path))
      return route.fulfill({ contentType: 'text/javascript', body: files.get(path) })
    return route.fulfill({ status: 204 })
  })
  await page.goto('https://fixture.test/')
  await expect(page.locator('#summary p')).toHaveText('Summary 1')
  await expect(page.locator('#details p')).toHaveText('Details 1')
  const toggle = (id) => page.locator('#' + id + ' button').click()
  for (let i = 0; i < 30; i++) {
    await toggle('summary')
    await toggle('details')
    await toggle('summary')
    await toggle('details')
  }
  await expect(page.locator('#summary p')).toHaveText(/^Summary \d+$/)
  await expect(page.locator('#details p')).toHaveText(/^Details \d+$/)
  expect(errors).toEqual([])
  expect(await page.evaluate(() => window.rejections)).toEqual([])
  expect(calls).toBeGreaterThanOrEqual(2)
})
