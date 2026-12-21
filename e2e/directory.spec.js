import { test, expect } from 'playwright/test'
import { build, preview } from 'vite'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

for (const mode of ['baseline', 'production']) {
  test.describe('React directory ' + mode, () => {
    let server, outDir
    test.beforeAll(async () => {
      outDir = mkdtempSync(join(tmpdir(), 'better-csr-directory-'))
      const config = { root: 'react-example', mode, build: { outDir }, logLevel: 'silent' }
      await build(config)
      server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } })
    })

    test.afterAll(async () => {
      await server?.close()
      if (outDir) rmSync(outDir, { recursive: true, force: true })
    })

    for (const success of [true, false]) {
      test(success ? 'loads ten users' : 'shows a failed request', async ({ page }) => {
        const api = Promise.withResolvers()
        let requests = 0
        await page.addInitScript(() => {
          window.__BETTER_CSR_DIAGNOSTICS__ = true
        })
        await page.route('**/api/users.json', async (route) => {
          requests++
          await api.promise
          if (success) await route.continue()
          else await route.fulfill({ status: 503 })
        })
        await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
        try {
          await expect(page.getByRole('status')).toBeVisible()
          await expect(page.locator('#directory-intro')).toHaveCount(mode === 'production' ? 1 : 0)
        } finally {
          api.resolve()
        }
        if (success) await expect(page.locator('section a')).toHaveCount(10)
        else await expect(page.getByRole('alert')).toContainText('Unable to load users')
        await expect(page.locator('aside')).toHaveCount(0)
        expect(requests).toBe(1)
        const adopted = await page.evaluate(() =>
          performance.getEntriesByType('mark').some((mark) => mark.name.endsWith('.adopted')),
        )
        expect(adopted).toBe(mode === 'production')
      })
    }
  })
}
