import { test, expect } from 'playwright/test'
import { createServer } from 'vite'
import betterCSR from '../vite.js'

// Vite sets NODE_ENV process-wide. Keep subsequent build fixtures independent.
let previous
test.beforeEach(() => {
  previous = process.env.NODE_ENV
  process.env.NODE_ENV = 'development'
})
test.afterEach(() => {
  if (previous === undefined) delete process.env.NODE_ENV
  else process.env.NODE_ENV = previous
})

for (const root of ['clients/strict', 'react18-example']) {
  test(root + ' development preserves native StrictMode replay', async ({ browser }) => {
    const counts = []
    for (const enabled of [false, true]) {
      const server = await createServer({
        root,
        configFile: false,
        logLevel: 'silent',
        server: { host: '127.0.0.1', port: 0, hmr: false },
        plugins: enabled
          ? [
              betterCSR({
                mode: 'explicit',
                strict: true,
                approve: { entry: 'main.js', route: '/', publicRead: true },
                adapters: { react: true },
              }),
            ]
          : [],
      })
      const page = await browser.newPage()
      try {
        await server.listen()
        const calls = [],
          errors = []
        page.on('pageerror', (error) => errors.push(error.message))
        await page.route('**/api/catalog.json', (route) => {
          calls.push(route.request().method())
          return route.fulfill({ json: { title: 'Live catalog' } })
        })
        const response = await page.goto(server.resolvedUrls.local[0])
        expect(await response.text()).not.toContain('__better_csr_')
        await expect(page.locator('main')).toHaveText('Live catalog')
        await expect.poll(() => calls.length).toBe(2)
        expect(calls).toEqual(['GET', 'GET'])
        expect(errors).toEqual([])
        counts.push(calls.length)
      } finally {
        await page.close()
        await server.close()
      }
    }
    expect(counts[1]).toBe(counts[0])
  })
}
