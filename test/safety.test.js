import test from 'node:test'
import assert from 'node:assert/strict'
import { criticalSheet } from '../document.js'
import { launch } from '../runtime.js'
import vm from 'node:vm'

const tag = '<link rel="stylesheet" crossorigin href="/assets/page.css">'
function inline(source, html = tag) {
  return criticalSheet(html, { 'assets/page.css': { source } })
}
test('one inline-safe sheet stays in place, including media and focus rules', () => {
  const styles = '@media (min-width:320px){button:focus-visible{color:red}}'
  assert.equal(
    inline(styles, 'before' + tag + 'after'),
    'before<style data-aq-critical>' + styles + '</style>after',
  )
})
test('links, policy attributes and URL-dependent styles retain original delivery', () => {
  for (const css of [
    '@import "app.css";',
    'a{background:url(/a.png)}',
    '</style><script>',
    'a{background:u\\rl(/a.png)}',
    '/*comment*/',
  ])
    assert.equal(inline(css), tag)
  for (const html of [tag + tag, tag.replace('crossorigin', 'integrity="abc"')])
    assert.equal(inline('a{color:red}', html), html)
})

function bootstrap(overrides = {}) {
  let elapsed = 0
  const marks = [],
    calls = []
  const context = vm.createContext({
    __BETTER_CSR_DIAGNOSTICS__: true,
    URL,
    AbortController,
    document: { readyState: 'loading', baseURI: 'https://local.test/' },
    location: new URL('https://local.test/'),
    navigator: {},
    setTimeout,
    clearTimeout,
    addEventListener() {},
    removeEventListener() {},
    performance: { now: () => elapsed, mark: (name) => marks.push(name) },
    fetch(path, opts) {
      calls.push(opts)
      return Promise.resolve('private-value')
    },
    ...overrides,
  })
  const script = '(' + launch.toString() + ')("example","/","/api/private.json")'
  vm.runInContext(script, context)
  return {
    calls,
    marks,
    context,
    advance: () => {
      elapsed = 10001
    },
  }
}
test('diagnostics omit URL and payload and a saved claim cannot be reused', async () => {
  const { context, marks } = bootstrap()
  const claim = context.example
  assert.equal(await claim(), 'private-value')
  assert.equal(claim(), undefined)
  assert.deepEqual(marks, [
    'better-csr.example.dispatch',
    'better-csr.example.adopted',
    'better-csr.example.fulfilled',
  ])
})
test('claim rechecks elapsed time independently of timer throttling', () => {
  const { context, calls, advance } = bootstrap()
  advance()
  assert.equal(context.example(), undefined)
  assert.equal(calls[0].signal.aborted, true)
})
test('pre-dispatch disable and browser restrictions produce no traffic', () => {
  for (const overrides of [
    { __BETTER_CSR_DISABLED__: true },
    { navigator: { onLine: false } },
    { navigator: { connection: { saveData: true } } },
    { navigator: { serviceWorker: { controller: {} } } },
  ])
    assert.equal(bootstrap(overrides).calls.length, 0)
})

test('native rendering can inline a reviewed stylesheet without adding a loader', async () => {
  const { default: betterCSR } = await import('../vite.js')
  const { resolve } = await import('node:path')
  const ctx = {
    filename: resolve('index.html'),
    bundle: { 'assets/page.css': { source: 'body{margin:0}' } },
  }
  for (const inlineStyles of [true, false]) {
    const plugin = betterCSR({ mode: 'explicit', rendering: { mode: 'native', inlineStyles } })
    plugin.configResolved({ root: process.cwd(), base: '/', build: {} })
    assert.equal(plugin.transformIndexHtml(tag, ctx), inlineStyles ? inline('body{margin:0}') : tag)
  }
})
