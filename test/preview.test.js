import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { build } from 'vite'
import betterCSR from '../vite.js'

async function compile(mode, source) {
  const reports = []
  const { output } = await build({
    root: 'example',
    configFile: false,
    logLevel: 'silent',
    build: { write: false, modulePreload: false },
    plugins: [
      source && {
        name: 'fixture',
        transform(_, id) {
          if (id.endsWith('/main.js')) return source
        },
      },
      mode &&
        betterCSR({
          mode,
          onReport: (row) => reports.push(row),
          approve: { entry: 'main.js', route: '/', binding: 'catalog', publicRead: true },
        }),
    ],
  })
  const html = output.find((o) => o.fileName === 'index.html').source
  const entry = output.find((o) => o.type === 'chunk')?.code
  return { html, entry, reports, script: html.match(/<script>(.*?)<\/script>/s)?.[1] }
}

const preview = await compile('explicit')
function simulate(bundle = preview, route = '/') {
  const events = new EventTarget()
  const main = {},
    button = {},
    calls = []
  const context = vm.createContext({
    document: {
      readyState: 'loading',
      baseURI: 'https://fixture.test/',
      querySelector: (s) => (s === 'main' ? main : button),
    },
    navigator: {},
    location: new URL(route, 'https://fixture.test'),
    URL,
    AbortController,
    performance,
    setTimeout,
    clearTimeout,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    fetch(path, options) {
      const pending = Promise.withResolvers()
      calls.push({ path, options, ...pending })
      return pending.promise
    },
  })
  if (bundle.script) vm.runInContext(bundle.script, context)
  return { main, button, calls, events, start: () => vm.runInContext(bundle.entry, context) }
}
const flush = () => new Promise((resolve) => setImmediate(resolve))

test('analysis matches plugin removal byte for byte', async () => {
  const native = await compile()
  const analysis = await compile('analyze')
  assert.equal(analysis.html, native.html)
  assert.equal(analysis.entry, native.entry)
  assert.deepEqual(
    analysis.reports.map((r) => r.decision),
    ['analyze-only', 'not-first-demand'],
  )
  assert.deepEqual(
    preview.reports.map((r) => r.decision),
    ['selected', 'not-first-demand'],
  )
})

for (const timing of ['pending', 'settled', 'rejected']) {
  test(timing + ' handover and independent refresh', async () => {
    const app = simulate()
    assert.equal(app.calls.length, 1)
    const first = app.calls[0]
    assert.equal(first.path, '/api/catalog.json')
    assert.equal(first.options.credentials, 'omit')
    assert.equal(first.options.redirect, 'error')
    if (timing === 'pending') app.start()
    if (timing === 'rejected') first.reject(new TypeError('offline'))
    else first.resolve(Response.json({ title: 'Summer' }))
    await flush()
    if (timing !== 'pending') app.start()
    await flush()
    assert.equal(app.main.textContent, timing === 'rejected' ? 'Catalog unavailable' : 'Summer')
    assert.equal(app.calls.length, 1)
    app.button.onclick()
    assert.equal(app.calls.length, 2)
  })
}

test('abandonment revokes unclaimed work', () => {
  const app = simulate()
  app.events.dispatchEvent(new Event('pagehide'))
  assert.equal(app.calls[0].options.signal.aborted, true)
  app.start()
  assert.equal(app.calls.length, 2)
})

test('unapproved route and blocked inline script leave native fetch intact', () => {
  for (const app of [simulate(preview, '/other'), simulate({ ...preview, script: null })]) {
    assert.equal(app.calls.length, 0)
    app.start()
    assert.equal(app.calls.length, 1)
  }
})

test('unverified calls stay native', async () => {
  for (const source of [
    'const catalog = fetch("/api/catalog.json")',
    'const catalog = fetch("/api/catalog.json", {method:"POST"})',
    'const catalog = fetch("/api/catalog.json",{credentials:"omit",redirect:"error"}); function fetch(){}',
    'const catalog = fetch("/api/other.json",{credentials:"omit",redirect:"error",signal: controller.signal})',
  ]) {
    const result = await compile('explicit', source)
    assert.equal(result.script, undefined)
    assert.equal(result.reports.length, 1)
  }
})
