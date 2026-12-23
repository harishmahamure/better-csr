import { test, expect } from 'playwright/test'
import { build } from 'vite'

const builds = new Map()
for (const scenario of ['baseline', 'shared', 'cancel', 'changed', 'query']) {
  test('public product dependency • ' + scenario, async ({ page }) => {
    const mode = scenario === 'baseline' ? 'baseline' : 'production'
    if (!builds.has(mode)) {
      const { output } = await build({
        root: 'dynamic',
        mode,
        build: { write: false },
        logLevel: 'silent',
      })
      builds.set(
        mode,
        new Map(output.map((item) => ['/' + item.fileName, item.code ?? item.source])),
      )
    }
    const files = builds.get(mode)
    const calls = [],
      errors = []
    const entry = Promise.withResolvers(),
      category = Promise.withResolvers(),
      product = Promise.withResolvers()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (request.isNavigationRequest())
        return route.fulfill({ contentType: 'text/html', body: files.get('/index.html') })
      if (path.startsWith('/api/')) {
        calls.push(path)
        if (path.startsWith('/api/products/')) {
          await product.promise
          return route.fulfill({
            json: path.endsWith('/2.json')
              ? { title: 'Lamp', categoryId: 20 }
              : { title: 'Notebook', categoryId: 10 },
          })
        }
        await category.promise
        return route.fulfill({ json: { name: 'Category', description: 'Description' } })
      }
      if (path.startsWith('/assets/index-')) await entry.promise
      if (files.has(path))
        return route.fulfill({ contentType: 'text/javascript', body: files.get(path) })
      return route.fulfill({ status: 204 })
    })
    const first = '/api/products/1.json'
    const changed = scenario === 'changed'
    try {
      await page.goto('https://fixture.test/products/1' + (scenario === 'query' ? '?test=1' : ''), {
        waitUntil: 'commit',
      })
      await page.waitForFunction(() => document.readyState !== 'loading')
      if (scenario === 'baseline' || scenario === 'query') expect(calls).toEqual([])
      else await expect.poll(() => calls).toEqual([first])
      if (changed) {
        product.resolve()
        await page.evaluate(() => history.replaceState({}, '', '/products/2'))
      }
      entry.resolve()
      if (!changed) {
        await expect.poll(() => calls).toEqual([first])
        product.resolve()
      }
      await expect(page.locator('h1')).toHaveText(changed ? 'Lamp' : 'Notebook')
      await expect
        .poll(() => calls.at(-1))
        .toBe(changed ? '/api/categories/20.json' : '/api/categories/10.json')
      if (scenario === 'cancel') {
        await page.locator('button').click()
        await expect(page.locator('#details')).toHaveText('Details cancelled')
      }
      category.resolve()
      await expect(page.locator('#category')).toHaveText('Category')
      await expect(page.locator('#details')).toHaveText(
        scenario === 'cancel' ? 'Details cancelled' : 'Description',
      )
      expect(calls).toEqual(
        changed
          ? [first, '/api/products/2.json', '/api/categories/20.json']
          : [first, '/api/categories/10.json'],
      )
      expect(errors).toEqual([])
    } finally {
      entry.resolve()
      category.resolve()
      product.resolve()
    }
  })
}
