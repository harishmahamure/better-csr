import { test, expect } from 'playwright/test'
import { build } from 'vite'
let files
test.beforeAll(async () => {
  const { output } = await build({
    root: 'react-sharing',
    configFile: false,
    logLevel: 'silent',
    build: { write: false },
  })
  files = new Map(output.map((file) => ['/' + file.fileName, file.code ?? file.source]))
})

for (const scenario of [
  'one unmount',
  'last unmount',
  'remount while pending',
  'remount after settlement',
]) {
  test('two React roots • ' + scenario, async ({ page }) => {
    const calls = [],
      errors = []
    const pending = Promise.withResolvers()
    page.on('pageerror', (error) => errors.push(error.message))
    // Test-only observation of the signal actually passed to the network.
    await page.addInitScript(() => {
      const send = window.fetch
      window.aborts = 0
      window.fetch = (input, init) => {
        if (input === '/api/catalog.json')
          init.signal.addEventListener('abort', () => window.aborts++)
        return send(input, init)
      }
    })
    await page.route('**/*', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/catalog.json') {
        const n = calls.push(route.request().method())
        if (n === 1) await pending.promise
        return route.fulfill({ json: { title: 'Summary ' + n, description: 'Details ' + n } })
      }
      if (path === '/')
        return route.fulfill({ contentType: 'text/html', body: files.get('/index.html') })
      if (files.has(path))
        return route.fulfill({ contentType: 'text/javascript', body: files.get(path) })
      return route.fulfill({ status: 204 })
    })
    const summary = page.locator('#summary p'),
      details = page.locator('#details p')
    const toggle = (name) => page.locator('#' + name + ' button').click()
    const aborts = () => page.evaluate(() => window.aborts)
    try {
      await page.goto('https://fixture.test/')
      await expect.poll(() => calls.length).toBe(1)
      await expect(summary).toHaveText('Loading…')
      await expect(details).toHaveText('Loading…')
      if (scenario === 'remount after settlement') {
        pending.resolve()
        await expect(details).toHaveText('Details 1')
        await expect(summary).toHaveText('Summary 1')
      }
      await toggle('summary')
      await expect(summary).toHaveCount(0)
      expect(await aborts()).toBe(0)
      if (scenario === 'last unmount') {
        await toggle('details')
        await expect.poll(aborts).toBe(1)
        await toggle('summary')
        await expect(summary).toHaveText('Summary 2')
      } else if (scenario.startsWith('remount')) await toggle('summary')
      pending.resolve()
      if (scenario !== 'last unmount') await expect(details).toHaveText('Details 1')
      if (scenario === 'one unmount') await expect(summary).toHaveCount(0)
      else
        await expect(summary).toHaveText(
          scenario === 'remount while pending' ? 'Summary 1' : 'Summary 2',
        )
      const two = scenario === 'last unmount' || scenario === 'remount after settlement'
      expect(calls).toEqual(two ? ['GET', 'GET'] : ['GET'])
      expect(await aborts()).toBe(scenario === 'last unmount' ? 1 : 0)
      expect(errors).toEqual([])
    } finally {
      pending.resolve()
    }
  })
}
