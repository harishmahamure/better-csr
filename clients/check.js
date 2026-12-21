import assert from 'node:assert/strict'
import vm from 'node:vm'
import { build } from 'vite'
import { JSDOM } from 'jsdom'
import { setTimeout as wait } from 'node:timers/promises'
import betterCSR from '../vite.js'

async function fixture(name, mode, moduleBudget) {
  const root = 'clients/' + name
  const rows = []
  const { output } = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    build: { write: false, modulePreload: false },
    plugins: [
      betterCSR({
        mode,
        moduleBudget,
        adapters: { axios: true, query: true, react: true },
        approve: { entry: 'main.js', binding: 'catalog', route: '/', publicRead: true },
        onReport: (row) => rows.push(row),
      }),
    ],
  })
  return { output, rows, html: output.find((f) => f.fileName === 'index.html').source }
}

async function run({ output, html }, timing, status, render = false) {
  const origin = 'https://fixture.test'
  const dom = new JSDOM(html, { url: origin, runScripts: 'outside-only', pretendToBeVisual: true })
  const context = dom.getInternalVMContext()
  const { window } = dom
  const { document } = window
  const calls = [],
    errors = []
  const gate = Promise.withResolvers()
  const modules = new Map()
  function link(id, parent) {
    const url = new URL(id, parent?.identifier ?? origin)
    assert.equal(url.origin, origin)
    const path = url.pathname.slice(1)
    if (!modules.has(path)) {
      const file = output.find((f) => f.fileName === path)
      assert.ok(file, path)
      modules.set(
        path,
        new vm.SourceTextModule(file.code ?? file.source, {
          context,
          identifier: url.href,
          initializeImportMeta(meta) {
            meta.url = url.href
          },
        }),
      )
    }
    return modules.get(path)
  }
  async function execute(id) {
    const mod = link(id)
    if (mod.status === 'unlinked') await mod.link(link)
    await mod.evaluate()
    return mod
  }
  async function until(predicate, message) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return
      await wait(5)
    }
    assert.fail(message + ' ' + errors.join(' '))
  }
  Object.assign(window, {
    Response,
    Headers,
    ReadableStream,
    TextEncoder,
    TextDecoder,
    AbortController,
    AbortSignal,
    Request: class extends Request {
      constructor(input, options) {
        super(typeof input === 'string' ? new URL(input, origin) : input, options)
      }
    },
    fetch: async (input, options) => {
      const request = new window.Request(input, options)
      calls.push([request.url, request.credentials, request.redirect])
      await gate.promise
      if (status === 0) throw new TypeError('Failed to fetch')
      return Response.json({ title: 'Summer' }, { status })
    },
  })
  window.addEventListener('error', (e) => errors.push(e.message))
  window.console.error = (...args) => errors.push(args.join(' '))
  try {
    for (const tag of document.querySelectorAll('script:not([src])')) {
      vm.runInContext(tag.textContent, context, { importModuleDynamically: execute })
    }
    if (timing !== 'native') {
      await until(() => calls.length, 'no early dispatch')
      if (timing === 'settled') {
        gate.resolve()
        await wait(10)
      }
    } else assert.equal(calls.length, 0)
    await execute(document.querySelector('script[type=module]').src)
    gate.resolve()
    if (render) {
      await until(
        () =>
          !document.querySelector('#aq-loader') &&
          document.querySelector('h1') &&
          (render === 'static' || document.querySelector('section')?.textContent === 'Summer'),
        'takeover',
      )
      assert.equal(document.querySelectorAll('h1').length, 1)
      assert.equal(calls.length, render === 'static' ? 0 : 1)
    } else {
      await until(() => !document.querySelector('main').textContent.startsWith('Loading'), 'result')
      assert.deepEqual(calls, [[origin + '/api/catalog.json', 'omit', 'error']])
    }
    assert.deepEqual(errors, [])
    return document.querySelector('main').textContent
  } finally {
    window.close()
  }
}

for (const name of ['direct', 'configured', 'query', 'hook', 'effect']) {
  const baseline = await fixture(name, 'off')
  const accelerated = await fixture(name, 'explicit', 32768)
  if (['direct', 'configured'].includes(name)) {
    const capped = await fixture(name, 'explicit')
    assert.equal(capped.rows.at(-1).decision, 'budget')
    assert.equal(await run(capped, 'native', 200), 'Summer')
  }
  for (const status of name === 'hook' ? [200, 500] : [200, 500, 0]) {
    const expected = await run(baseline, 'native', status)
    if (status === 0) assert.notEqual(expected, 'Summer')
    else
      assert.equal(
        expected,
        status === 500 && ['direct', 'configured'].includes(name) ? 'ERR_BAD_RESPONSE' : 'Summer',
      )
    for (const timing of ['settled', 'pending']) {
      assert.equal(await run(accelerated, timing, status), expected)
    }
  }
  console.log(name, 'pending, settled, HTTP 200 and 500 matched baseline')
}
process.env.AQ_MODE = 'explicit'
for (const mode of ['static', 'shell', 'loader', 'skeleton']) {
  process.env.AQ_RENDER = mode
  const { output } = await build({
    root: 'rendering',
    logLevel: 'silent',
    build: { write: false, modulePreload: false },
  })
  await run(
    { output, html: output.find((f) => f.fileName === 'index.html').source },
    'native',
    200,
    mode,
  )
  console.log(mode, 'DOM takeover passed')
}

// Negative fixtures use the same resolved packages as the positive builds.
for (const [name, before, after] of [
  ['hook', 'queryKey:', 'enabled: false, queryKey:'],
  ['query', 'queryKey:', 'retry: 2, queryKey:'],
  ['effect', 'const catalog =', 'if (document.hidden) return; const catalog ='],
  ['direct', 'const catalog =', 'axios.defaults.timeout = 100; const catalog ='],
  ['direct', "redirect: 'error'", "redirect: 'follow'"],
  ['configured', 'withCredentials: false', 'withCredentials: true'],
]) {
  let changed = false
  const { output } = await build({
    root: 'clients/' + name,
    configFile: false,
    logLevel: 'silent',
    build: { write: false },
    plugins: [
      {
        name: 'negative-case',
        transform(code, id) {
          if (
            id.endsWith(name === 'configured' ? '/client.js' : '/main.js') &&
            code.includes(before)
          ) {
            changed = true
            return code.replace(before, after)
          }
        },
      },
      betterCSR({
        mode: 'explicit',
        moduleBudget: 32768,
        adapters: { react: true, query: true, axios: true },
        approve: { entry: 'main.js', route: '/', binding: 'catalog', publicRead: true },
      }),
    ],
  })
  assert.ok(changed)
  assert.ok(!output.find((f) => f.fileName === 'index.html').source.includes('__better_csr_'), name)
}
console.log('Six unsupported client variants stayed native')
