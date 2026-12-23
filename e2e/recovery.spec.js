import { createServer } from 'node:http'
import { once } from 'node:events'
import { test, expect } from 'playwright/test'
import { fixture } from '../tools/build.js'

const origin = 'https://fixture.test'
const builds = new Map()
async function install(page, handler, mode = 'explicit') {
  if (!builds.has(mode)) builds.set(mode, (await fixture('example', mode)).files)
  const files = builds.get(mode)
  const calls = [],
    errors = [],
    unexpected = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.origin !== origin || url.pathname === '/unexpected') unexpected.push(url.href)
  })
  await page.addInitScript(() => {
    window.__BETTER_CSR_DIAGNOSTICS__ = true
    window.rejections = []
    window.addEventListener('unhandledrejection', (event) =>
      window.rejections.push(String(event.reason)),
    )
  })
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === '/api/catalog.json') {
      calls.push(route.request().method())
      return handler(route, calls.length)
    }
    const name = url.pathname === '/' ? '/index.html' : url.pathname
    if (!files.has(name)) return route.fulfill({ status: 404 })
    return route.fulfill({
      contentType: name.endsWith('.js') ? 'text/javascript' : 'text/html',
      body: files.get(name),
    })
  })
  return { calls, errors, unexpected }
}
for (const [label, fail] of [
  ['connection reset', (route) => route.abort('connectionreset')],
  ['offline error', (route) => route.abort('internetdisconnected')],
  [
    'unavailable',
    (route) => route.fulfill({ status: 503, headers: { 'retry-after': '2' }, body: 'unavailable' }),
  ],
  ['invalid JSON', (route) => route.fulfill({ status: 200, body: '{' })],
]) {
  test(label + ' preserves native failure and explicit refresh', async ({ context }) => {
    for (const mode of ['off', 'explicit']) {
      const page = await context.newPage()
      try {
        const { calls, errors, unexpected } = await install(
          page,
          (route, count) =>
            count === 1 ? fail(route) : route.fulfill({ json: { title: 'Recovered' } }),
          mode,
        )
        await page.goto(origin)
        await expect(page.locator('main')).toHaveText('Catalog unavailable')
        expect(calls).toEqual(['GET'])
        await page.locator('button').click()
        await expect(page.locator('main')).toHaveText('Recovered')
        expect(calls).toEqual(['GET', 'GET'])
        expect(errors).toEqual([])
        expect(unexpected).toEqual([])
        expect(await page.evaluate(() => window.rejections)).toEqual([])
      } finally {
        await page.close()
      }
    }
  })
}

test('reloads and separate tabs own their responses', async ({ page, context }) => {
  const first = await install(page, (route, count) =>
    route.fulfill({ json: { title: 'First ' + count } }),
  )
  await page.goto(origin)
  await expect(page.locator('main')).toHaveText('First 1')
  await page.reload()
  await expect(page.locator('main')).toHaveText('First 2')
  const tab = await context.newPage()
  try {
    const second = await install(tab, (route) => route.fulfill({ json: { title: 'Second' } }))
    await tab.goto(origin)
    await expect(tab.locator('main')).toHaveText('Second')
    expect(second.calls).toEqual(['GET'])
    await expect(page.locator('main')).toHaveText('First 2')
    expect(first.calls).toEqual(['GET', 'GET'])
  } finally {
    await tab.close()
  }
})
test('disabled JavaScript dispatches no API request', async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false })
  try {
    const { calls } = await install(page, (route) => route.abort())
    await page.goto(origin)
    expect(calls).toEqual([])
  } finally {
    await page.close()
  }
})

// WebKit's route.fulfill cannot synthesize 302s. Count actual requests at both servers.
async function listen(handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
for (const crossOrigin of [false, true]) {
  test(
    (crossOrigin ? 'cross' : 'same') + '-origin redirect never reaches the destination',
    async ({ context }) => {
      let forwarded = 0
      const other = await listen((_, res) => {
        forwarded++
        res.end()
      })
      try {
        for (const mode of ['off', 'explicit']) {
          const { files } = await fixture('example', mode)
          let count = 0
          const app = await listen((req, res) => {
            if (req.url === '/api/catalog.json') {
              if (++count === 1) {
                res.writeHead(302, { location: (crossOrigin ? other.origin : '') + '/unexpected' })
                return res.end()
              }
              res.setHeader('Content-Type', 'application/json')
              return res.end('{"title":"Recovered"}')
            }
            if (req.url === '/unexpected') forwarded++
            const path = req.url === '/' ? '/index.html' : req.url
            if (!files.has(path)) {
              res.writeHead(404)
              return res.end()
            }
            res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/html')
            res.end(files.get(path))
          })
          const page = await context.newPage()
          try {
            await page.goto(app.origin)
            await expect(page.locator('main')).toHaveText('Catalog unavailable')
            expect(count).toBe(1)
            await page.locator('button').click()
            await expect(page.locator('main')).toHaveText('Recovered')
            expect(count).toBe(2)
            expect(forwarded).toBe(0)
          } finally {
            await page.close()
            app.close()
          }
        }
      } finally {
        other.close()
      }
    },
  )
}

test('public reads omit active and expired session cookies across login and logout', async ({
  page,
  context,
}) => {
  for (const mode of ['off', 'explicit']) {
    const { files } = await fixture('example', mode)
    const documents = [],
      reads = []
    const app = await listen((req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      if (req.url === '/api/catalog.json') {
        reads.push([req.headers.cookie, req.headers.authorization])
        res.setHeader('Content-Type', 'application/json')
        return res.end(JSON.stringify({ title: 'Public ' + reads.length }))
      }
      if (req.url === '/') documents.push(req.headers.cookie)
      const path = req.url === '/' ? '/index.html' : req.url
      if (!files.has(path)) {
        res.writeHead(404)
        return res.end()
      }
      res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/html')
      res.end(files.get(path))
    })
    try {
      for (const session of [null, 'alice', 'bob', 'expired', 'alice', null]) {
        await context.clearCookies()
        if (session)
          await context.addCookies([
            {
              name: 'session',
              value: session,
              url: app.origin + '/',
              httpOnly: true,
              expires: Math.floor(Date.now() / 1000) + (session === 'expired' ? -600 : 600),
            },
          ])
        const active = session && session !== 'expired'
        const expected = documents.length + 1
        await page.goto(app.origin)
        await expect(page.locator('main')).toHaveText('Public ' + expected)
        expect(documents.at(-1)).toBe(active ? 'session=' + session : undefined)
        expect(reads).toHaveLength(expected)
        expect(reads.at(-1)).toEqual([undefined, undefined])
      }
    } finally {
      app.close()
    }
  }
})
