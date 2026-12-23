import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { build } from 'vite'
import betterCSR from '../vite.js'
import { renderDocument } from '../document.js'

const reports = []
const approve = { entry: 'main.js', route: '/', publicRead: true }
async function compile(root, options) {
  return (
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      build: { write: false, modulePreload: false },
      plugins: [betterCSR({ mode: 'explicit', onReport: (row) => reports.push(row), ...options })],
    })
  ).output
}
const artifacts = await compile('services', { approve })
const html = artifacts.find((a) => a.fileName === 'index.html').source
const script = html.match(/<script>(.*?)<\/script>/s)[1]
const entry = artifacts.find((a) => a.type === 'chunk').code
const moduleFile = artifacts.find((a) => a.fileName.startsWith('assets/aq-'))
const decoder = await import('data:text/javascript,' + encodeURIComponent(moduleFile.source))
const flush = () => new Promise((resolve) => setImmediate(resolve))

function simulate() {
  const events = new EventTarget()
  const main = {},
    calls = []
  const load = Promise.withResolvers()
  const context = vm.createContext({
    document: {
      readyState: 'loading',
      baseURI: 'https://fixture.test/',
      querySelector: (s) => (s === 'main' ? main : {}),
    },
    navigator: {},
    location: new URL('https://fixture.test/'),
    URL,
    AbortController,
    performance,
    setTimeout,
    clearTimeout,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    fetch(path, options) {
      calls.push({ path, options })
      return Promise.resolve(Response.json({ title: 'Summer' }))
    },
    load: () => load.promise,
  })
  assert.ok(script.includes('import("/' + moduleFile.fileName + '")'))
  vm.runInContext(script.replace('import("/' + moduleFile.fileName + '")', 'load()'), context)
  return { load, calls, events, main, start: () => vm.runInContext(entry, context) }
}

test('aliased service uses emitted decoder and one request', async () => {
  assert.equal(reports[0].strategy, 'microbundle')
  assert.ok(reports[0].launcherGzip <= 2048)
  const app = simulate()
  app.load.resolve(decoder)
  await flush()
  assert.equal(app.calls.length, 1)
  app.start()
  await flush()
  assert.equal(app.calls.length, 1)
  assert.equal(app.main.textContent, 'Summer')
})

for (const event of ['native', 'import-error', 'pagehide', 'better-csr:disable']) {
  test(event + ' prevents a late module dispatch', async () => {
    const app = simulate()
    if (event === 'native') app.start()
    else if (event === 'import-error') app.load.reject(new Error('missing'))
    else app.events.dispatchEvent(new Event(event))
    app.load.resolve(decoder)
    await flush()
    if (event !== 'native') {
      assert.equal(app.calls.length, 0)
      app.start()
    }
    await flush()
    assert.equal(app.calls.length, 1)
    assert.equal(app.main.textContent, 'Summer')
  })
}

test('policy mismatch has no optional artifacts and strict mode fails', async () => {
  const wrong = { approve: { ...approve, binding: 'unknown' } }
  const output = await compile('services', wrong)
  assert.ok(!output.some((a) => a.fileName.startsWith('assets/aq-')))
  await assert.rejects(compile('services', { ...wrong, strict: true }), /not eligible/)
})

test('loader outside the application root has a recovery control', () => {
  const html = renderDocument('<head></head><div id="root"></div>', '.', { mode: 'loader' })
  assert.match(html, /role="status"/)
  assert.match(html, /Try again/)
  assert.ok(html.endsWith('<div id="root"></div>'))
})

test('unavailable adapters are reported and nested fetch stays native', async () => {
  const rows = []
  const { output } = await build({
    root: 'example',
    configFile: false,
    logLevel: 'silent',
    build: { write: false, rolldownOptions: { external: ['axios', '@tanstack/react-query'] } },
    plugins: [
      {
        name: 'imports',
        transform(_, id) {
          if (id.endsWith('/main.js'))
            return `
          import axios from 'axios'
          import { useQuery } from '@tanstack/react-query'
          const catalog = useQuery({ queryKey: ['catalog'], queryFn: () =>
            fetch('/api/catalog.json', { credentials: 'omit', redirect: 'error' }) })
          console.log(catalog, axios)
        `
        },
      },
      betterCSR({ mode: 'explicit', approve, onReport: (row) => rows.push(row) }),
    ],
  })
  assert.deepEqual(
    rows.map((row) => row.decision),
    ['missing-integration', 'missing-integration', 'unknown-binding-or-import'],
  )
  assert.ok(!output.find((file) => file.fileName === 'index.html').source.includes('__better_csr_'))
})

test('a removed output entry cannot leave a speculative bootstrap behind', async () => {
  const transform = (strict) =>
    build({
      root: 'example',
      configFile: false,
      logLevel: 'silent',
      build: { write: false },
      plugins: [
        {
          name: 'remove-entry',
          transformIndexHtml(html) {
            return html.replace(/<script[^>]*src="[^"]+"[^>]*><\/script>/, '')
          },
        },
        betterCSR({ mode: 'explicit', strict, approve }),
      ],
    })
  const { output } = await transform(false)
  const html = output.find((item) => item.fileName === 'index.html').source
  assert.ok(!html.includes('__better_csr_'))
  await assert.rejects(transform(true), /missing from output document/)
})
