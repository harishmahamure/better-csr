import { createHash } from 'node:crypto'
import { test, expect } from 'playwright/test'
import { build } from 'vite'

for (const mode of ['baseline', 'production', 'blocked', 'hash']) {
  test('independent startup reads • ' + mode, async ({ page }) => {
    const { output } = await build({
      root: 'parallel',
      mode: mode === 'baseline' ? 'baseline' : 'production',
      logLevel: 'silent',
      build: { write: false },
    })
    const html = output.find((f) => f.fileName === 'index.html').source
    const headers = {}
    if (mode === 'blocked') headers['Content-Security-Policy'] = "script-src 'self'"
    if (mode === 'hash') {
      const script = html.match(/<script>(.*?)<\/script>/s)[1]
      const digest = createHash('sha256').update(script).digest('base64')
      headers['Content-Security-Policy'] = "script-src 'self' 'sha256-" + digest + "'"
    }
    const entry = output.find((f) => f.type === 'chunk')
    const gate = Promise.withResolvers()
    const entryRequested = Promise.withResolvers()
    const calls = [],
      errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    await page.addInitScript(() =>
      window.addEventListener('unhandledrejection', () => {
        window.unhandled = true
      }),
    )
    await page.route('**/*', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/') return route.fulfill({ headers, contentType: 'text/html', body: html })
      if (path === '/' + entry.fileName) {
        entryRequested.resolve()
        await gate.promise
        return route.fulfill({ contentType: 'text/javascript', body: entry.code })
      }
      if (path.startsWith('/api/')) {
        calls.push([path, route.request().method(), await route.request().headerValue('cookie')])
        if (path === '/api/stores.json') return route.abort()
        return route.fulfill({ json: { name: 'Books' } })
      }
      return route.fulfill({ status: 204 })
    })
    await page
      .context()
      .addCookies([{ name: 'secret', value: 'test', url: 'https://fixture.test' }])
    await page.goto('https://fixture.test/', { waitUntil: 'commit' })
    try {
      if (mode === 'production' || mode === 'hash') await expect.poll(() => calls.length).toBe(2)
      else {
        await entryRequested.promise
        await page.waitForFunction(() => document.readyState !== 'loading')
        expect(calls).toHaveLength(0)
      }
    } finally {
      gate.resolve()
    }
    await expect(page.locator('main')).toHaveText('Books / Unavailable')
    expect(calls.sort()).toEqual([
      ['/api/products.json', 'GET', null],
      ['/api/stores.json', 'GET', null],
    ])
    expect(errors).toEqual([])
    expect(await page.evaluate(() => window.unhandled)).toBeFalsy()
  })
}
