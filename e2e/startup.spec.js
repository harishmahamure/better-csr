import { test, expect } from 'playwright/test'
import { build } from 'vite'
import { fixture } from '../tools/build.js'

const cache = new Map()
async function application(root, variant = 'shell') {
  const key = root + '/' + variant
  if (!cache.has(key)) {
    process.env.AQ_MODE = 'explicit'
    process.env.AQ_RENDER = variant
    const { output } = await build({
      root,
      build: { write: false },
      logLevel: 'silent',
    })
    cache.set(key, new Map(output.map((f) => ['/' + f.fileName, f.code ?? f.source])))
  }
  return cache.get(key)
}

const origin = 'https://fixture.test'
async function serve(page, files) {
  const entry = Promise.withResolvers()
  const api = Promise.withResolvers()
  const errors = []
  const calls = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.addInitScript(() => {
    window.__BETTER_CSR_DIAGNOSTICS__ = true
    window.addEventListener('aq:commit', () => {
      window.committed = true
    })
  })
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) {
      errors.push('Unexpected external request')
      return route.abort()
    }
    if (url.pathname === '/api/catalog.json') {
      calls.push(route.request().method())
      await api.promise
      return route.fulfill({ json: { title: 'Summer catalog' } })
    }
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 })
    const path = url.pathname === '/' ? '/index.html' : url.pathname
    if (!files.has(path)) return route.fulfill({ status: 404 })
    if (path.startsWith('/assets/index-') && path.endsWith('.js')) await entry.promise
    const type = path.endsWith('.js')
      ? 'text/javascript'
      : path.endsWith('.css')
        ? 'text/css'
        : 'text/html'
    await route.fulfill({ contentType: type, body: files.get(path) })
  })
  return { entry, api, errors, calls }
}

async function marked(page, event) {
  await page.waitForFunction(
    (suffix) =>
      performance
        .getEntriesByType('mark')
        .some((e) => e.name.startsWith('better-csr.') && e.name.endsWith('.' + suffix)),
    event,
    { timeout: 5000 },
  )
}

for (const root of [
  'example',
  'services',
  'clients/direct',
  'clients/configured',
  'clients/query',
  'clients/prefetch',
  'clients/text',
  'clients/hook',
  'clients/effect',
  'clients/strict',
  'react18-example',
]) {
  for (const timing of ['settled', 'pending']) {
    test(root + ' ' + timing, async ({ page }) => {
      const { entry, api, errors, calls } = await serve(page, await application(root))
      const accepts = []
      page.on('request', (request) => {
        if (request.url().endsWith('/api/catalog.json')) accepts.push(request.headers().accept)
      })
      await page.goto(origin, { waitUntil: 'commit' })
      try {
        await marked(page, 'dispatch')
        if (timing === 'settled') {
          api.resolve()
          await marked(page, 'fulfilled')
        }
        entry.resolve()
        await marked(page, 'adopted')
      } finally {
        entry.resolve()
        api.resolve()
      }
      await expect(page.locator('main')).toHaveText('Summer catalog')
      expect(calls).toEqual(['GET'])
      if (root === 'clients/text') expect(accepts).toEqual(['text/plain'])
      expect(errors).toEqual([])
    })
  }
}

for (const mode of ['off', 'analyze', 'explicit']) {
  test('same application ' + mode, async ({ page }) => {
    const { files } = await fixture('example', mode)
    const { entry, api, errors, calls } = await serve(page, files)
    api.resolve()
    await page.goto(origin, { waitUntil: 'commit' })
    try {
      await expect(page.locator('main')).toHaveText('Loading catalog…')
      if (mode === 'explicit') await marked(page, 'fulfilled')
      expect(calls).toHaveLength(mode === 'explicit' ? 1 : 0)
    } finally {
      entry.resolve()
    }
    await expect(page.locator('main')).toHaveText('Summer catalog')
    expect(calls).toHaveLength(1)
    const refresh = page.waitForResponse('**/api/catalog.json')
    await page.getByRole('button', { name: 'Refresh' }).click()
    await refresh
    expect(calls).toEqual(['GET', 'GET'])
    expect(errors).toEqual([])
  })
}

for (const mode of ['static', 'shell', 'loader', 'skeleton']) {
  test('React ' + mode, async ({ page }) => {
    const { entry, api, errors, calls } = await serve(page, await application('rendering', mode))
    api.resolve()
    await page.goto(origin, { waitUntil: 'commit' })
    try {
      await expect(
        page.locator(['loader', 'skeleton'].includes(mode) ? '#aq-loader' : 'h1'),
      ).toBeVisible()
      expect(calls).toHaveLength(0)
    } finally {
      entry.resolve()
    }
    await page.waitForFunction(() => window.committed)
    if (mode !== 'static') await expect(page.locator('section')).toHaveText('Summer catalog')
    await expect(page.locator('#aq-loader')).toHaveCount(0)
    expect(calls).toHaveLength(mode === 'static' ? 0 : 1)
    expect(errors).toEqual([])
  })
}
