// A synthetic compiler and bootstrap check. No network or browser timing claims.
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { runInNewContext } from 'node:vm'
import { build } from 'vite'
import betterCSR from '../vite.js'

export async function admission(marked, limit) {
  const decisions = []
  const source = Array.from(
    { length: marked },
    (_, i) =>
      'const item' +
      i +
      "=fetch('/api/items" +
      i +
      ".json',{critical:true,credentials:'omit',redirect:'error'});",
  ).join('\n')
  const options = {
    root: 'example',
    configFile: false,
    logLevel: 'silent',
    build: { write: false, modulePreload: false },
    plugins: [
      {
        name: 'synthetic-input',
        transform(_, id) {
          if (id.endsWith('/main.js')) return source
        },
      },
      betterCSR({
        mode: 'explicit',
        strict: true,
        approve: { entry: 'main.js', publicRead: true, route: '/' },
        requests: { maxConcurrent: limit },
        onReport: (row) => decisions.push(row),
      }),
    ],
  }
  const start = performance.now()
  const { output } = await build(options)
  const buildMs = performance.now() - start
  const html = output.find((item) => item.fileName === 'index.html').source
  const script = html.match(/<script>(.*?)<\/script>/s)[1]
  const launcherGzip = gzipSync(script).length
  const events = new EventTarget()
  const calls = []
  const scope = {
    location: new URL('https://test.invalid/'),
    navigator: {},
    URL,
    performance,
    AbortController,
    document: { readyState: 'loading', baseURI: 'https://test.invalid/' },
    setTimeout,
    clearTimeout,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    fetch(path, options) {
      calls.push({ path, options })
      return Promise.resolve(new Response(null))
    },
  }
  const admitted = Math.min(marked, limit)
  const expected = Array.from({ length: admitted }, (_, i) => '/api/items' + i + '.json')
  try {
    runInNewContext(script, scope)
    assert.deepEqual(
      calls.map((row) => row.path),
      expected,
    )
    assert.equal(decisions.length, marked)
    assert.equal(decisions.filter((row) => row.decision === 'selected').length, admitted)
    assert.equal(
      decisions.filter((row) => row.decision === 'request-limit').length,
      marked - admitted,
    )
    assert.equal(decisions[admitted - 1].launcherGzip, launcherGzip)
    assert.ok(launcherGzip < 2048)
  } finally {
    events.dispatchEvent(new Event('pagehide'))
  }
  assert.ok(calls.every((row) => row.options.signal.aborted))
  assert.ok(!Object.keys(scope).some((key) => key.startsWith('__better_csr_')))
  return { marked, limit, admitted, native: marked - admitted, launcherGzip, buildMs }
}
