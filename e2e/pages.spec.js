import { test, expect } from 'playwright/test'
import { build } from 'vite'

let files
test.beforeAll(async () => {
  const { output } = await build({
    root: 'multi-page',
    logLevel: 'silent',
    build: { write: false },
  })
  files = new Map(output.map((file) => ['/' + file.fileName, file.code ?? file.source]))
})
for (const [url, document, name, early] of [
  ['/', '/index.html', 'products', true],
  ['/stores/', '/stores/index.html', 'stores', true],
  ['/other.html', '/other.html', 'other', false],
  ['/stores/?private=1', '/stores/index.html', 'stores', false],
  ['/wrong/', '/index.html', 'products', false],
]) {
  test('page isolation ' + url, async ({ page }) => {
    const calls = [],
      errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    await page.addInitScript(() => {
      window.__BETTER_CSR_DIAGNOSTICS__ = true
    })
    await page.route('**/*', async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (request.isNavigationRequest())
        return route.fulfill({ contentType: 'text/html', body: files.get(document) })
      if (path.startsWith('/api/')) {
        calls.push(path)
        return route.fulfill({ json: { name: path.split('/').pop().split('.')[0] } })
      }
      if (files.has(path))
        return route.fulfill({ contentType: 'text/javascript', body: files.get(path) })
      return route.fulfill({ status: 204 })
    })
    await page.goto('https://fixture.test' + url)
    await expect(page.locator('main')).toHaveText(name)
    expect(calls).toEqual(['/api/' + name + '.json'])
    const marks = await page.evaluate(() =>
      performance.getEntriesByType('mark').map((mark) => mark.name.split('.').pop()),
    )
    expect(marks.filter((mark) => mark === 'adopted')).toHaveLength(early ? 1 : 0)
    expect(marks.filter((mark) => mark === 'dispatch')).toHaveLength(early ? 1 : 0)
    expect(errors).toEqual([])
  })
}
