import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, expect } from 'playwright/test'
import { build, createServer } from 'vite'
import betterCSR from '../vite.js'

let previousEnv
test.beforeEach(() => {
  previousEnv = process.env.NODE_ENV
})
test.afterEach(() => {
  if (previousEnv === undefined) delete process.env.NODE_ENV
  else process.env.NODE_ENV = previousEnv
})

async function startStatic(files, apiHandler) {
  const server = createHttpServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/api/catalog.json') return apiHandler(req, res)
    const path = url.pathname === '/' ? '/index.html' : url.pathname
    if (!files.has(path)) {
      res.writeHead(404)
      return res.end()
    }
    res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/html')
    res.end(files.get(path))
  })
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

async function buildReactFixture(root, mode, plugins = [], strict = false) {
  const { output } = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    build: { write: false },
    plugins: [
      ...plugins,
      betterCSR({
        mode,
        strict,
        adapters: { react: true },
        approve: { entry: 'main.js', route: '/', publicRead: true },
      }),
    ],
  })
  return new Map(output.map((file) => ['/' + file.fileName, file.code ?? file.source]))
}

for (const root of ['clients/strict', 'react18-example']) {
  test(root + ' production StrictMode parity adopts once', async ({ browser }) => {
    const results = {}
    for (const mode of ['off', 'explicit']) {
      const files = await buildReactFixture(root, mode, [], mode === 'explicit')
      expect(files.get('/index.html').includes('__better_csr_')).toBe(mode === 'explicit')
      let calls = 0
      const server = await startStatic(files, (_req, res) => {
        calls++
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        })
        res.end(JSON.stringify({ title: 'Live catalog' }))
      })
      const page = await browser.newPage()
      try {
        const errors = []
        page.on('pageerror', (error) => errors.push(error.message))
        await page.addInitScript(() => {
          window.__BETTER_CSR_DIAGNOSTICS__ = true
        })
        await page.goto(server.origin)
        await expect(page.locator('main')).toHaveText('Live catalog')
        const marks = await page.evaluate(() =>
          performance
            .getEntriesByType('mark')
            .map((m) => m.name)
            .filter((name) => name.endsWith('.adopted')),
        )
        expect(errors).toEqual([])
        expect(calls).toBe(1)
        expect(marks).toHaveLength(mode === 'explicit' ? 1 : 0)
        results[mode] = { calls, adopted: marks.length }
      } finally {
        await page.close()
        server.close()
      }
    }
    expect(results.explicit.calls).toBe(results.off.calls)
  })

  test(
    root + ' concurrent startTransition interruption preserves effect parity',
    async ({ browser }) => {
      const results = {}
      const concurrentPlugin = {
        name: 'concurrent-transition',
        transform(code, id) {
          if (!id.endsWith('/main.js')) return
          return code
            .replace(
              "import { StrictMode, createElement, useEffect, useState } from 'react'",
              "import { StrictMode, createElement, startTransition, useEffect, useState } from 'react'",
            )
            .replace(
              'function App() {',
              `function App() {
  const [urgent, setUrgent] = useState(0)
  const [draft, setDraft] = useState(0)
  useEffect(() => {
    window.__effectRuns = (window.__effectRuns ?? 0) + 1
  }, [urgent])`,
            )
            .replace(
              'return title',
              `return createElement(
    'div',
    null,
    createElement('span', { id: 'title' }, title),
    createElement('span', { id: 'state' }, urgent + ':' + draft),
    createElement('button', {
      id: 'interrupt',
      onClick: () => {
        startTransition(() => setDraft((n) => n + 1))
        setUrgent((n) => n + 1)
      },
    }, 'Trigger'),
  )`,
            )
        },
      }
      for (const mode of ['off', 'explicit']) {
        const files = await buildReactFixture(root, mode, [concurrentPlugin])
        // Concurrent transition trees fall outside the promoted grammar and stay native.
        expect(files.get('/index.html').includes('__better_csr_')).toBe(false)
        let calls = 0
        const server = await startStatic(files, (_req, res) => {
          calls++
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          })
          res.end(JSON.stringify({ title: 'Concurrent catalog' }))
        })
        const page = await browser.newPage()
        try {
          const errors = []
          page.on('pageerror', (error) => errors.push(error.message))
          await page.goto(server.origin)
          await expect(page.locator('#title')).toHaveText('Concurrent catalog')
          await page.locator('#interrupt').click()
          await page.locator('#interrupt').click()
          await expect(page.locator('#state')).toHaveText('2:2')
          const effectRuns = await page.evaluate(() => window.__effectRuns)
          expect(errors).toEqual([])
          expect(calls).toBe(1)
          results[mode] = { calls, effectRuns, state: await page.locator('#state').textContent() }
        } finally {
          await page.close()
          server.close()
        }
      }
      expect(results.explicit).toEqual(results.off)
    },
  )

  test(
    root + ' hydrateRoot with mismatched server markup recovers identically',
    async ({ browser }) => {
      const results = {}
      const hydratePlugin = {
        name: 'hydrate-mismatch',
        transform(code, id) {
          if (!id.endsWith('/main.js')) return
          return code
            .replaceAll('createRoot', 'hydrateRoot')
            .replace(
              "hydrateRoot(document.getElementById('catalog')).render(",
              "hydrateRoot(document.getElementById('catalog'), ",
            )
        },
        transformIndexHtml(html) {
          return html.replace(
            '<main id="catalog">Loading catalog…</main>',
            '<main id="catalog"><span>Server mismatch</span></main>',
          )
        },
      }
      for (const mode of ['off', 'explicit']) {
        const files = await buildReactFixture(root, mode, [hydratePlugin])
        expect(files.get('/index.html').includes('__better_csr_')).toBe(false)
        let calls = 0
        const server = await startStatic(files, (_req, res) => {
          calls++
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          })
          res.end(JSON.stringify({ title: 'Hydrated catalog' }))
        })
        const page = await browser.newPage()
        try {
          await page.goto(server.origin)
          await expect(page.locator('main')).toHaveText('Hydrated catalog')
          expect(calls).toBe(1)
          results[mode] = { calls, text: await page.locator('main').textContent() }
        } finally {
          await page.close()
          server.close()
        }
      }
      expect(results.explicit).toEqual(results.off)
    },
  )
}

test('real Vite HMR edit on mounted app preserves parity', async ({ browser }) => {
  process.env.NODE_ENV = 'development'
  const base = resolve('clients/strict')
  const original = readFileSync(join(base, 'main.js'), 'utf8')
  const counts = {}
  for (const enabled of [false, true]) {
    const tempRoot = mkdtempSync(join(tmpdir(), 'better-csr-hmr-'))
    cpSync(join(base, 'index.html'), join(tempRoot, 'index.html'))
    writeFileSync(join(tempRoot, 'main.js'), original)
    const server = await createServer({
      root: tempRoot,
      configFile: false,
      logLevel: 'silent',
      resolve: {
        alias: {
          react: resolve('clients/node_modules/react'),
          'react-dom/client': resolve('clients/node_modules/react-dom/client'),
          'react-dom': resolve('clients/node_modules/react-dom'),
        },
      },
      server: { host: '127.0.0.1', port: 0, hmr: true },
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
      const errors = []
      let calls = 0
      page.on('pageerror', (error) => errors.push(error.message))
      await page.route('**/api/catalog.json', (route) => {
        calls++
        return route.fulfill({ json: { title: 'Live catalog' } })
      })
      const response = await page.goto(server.resolvedUrls.local[0])
      expect(await response.text()).not.toContain('__better_csr_')
      await expect(page.locator('main')).toHaveText('Live catalog')
      const initialCalls = calls
      writeFileSync(
        join(tempRoot, 'main.js'),
        original.replace('return title', "return title + ' (edited)'"),
      )
      await expect(page.locator('main')).toHaveText('Live catalog (edited)', { timeout: 10000 })
      expect(errors).toEqual([])
      counts[enabled ? 'explicit' : 'off'] = { initialCalls, finalCalls: calls }
    } finally {
      await page.close()
      await server.close()
      rmSync(tempRoot, { recursive: true, force: true })
    }
  }
  expect(counts.explicit.initialCalls).toBe(counts.off.initialCalls)
  expect(counts.explicit.finalCalls).toBeGreaterThanOrEqual(counts.explicit.initialCalls)
})
