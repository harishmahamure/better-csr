import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { build } from 'vite'
import betterCSR from '../vite.js'

async function compile(mode, source, approval = { binding: 'catalog' }, options = {}) {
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
          ...options,
          onReport: (row) => reports.push(row),
          approve: { entry: 'main.js', route: '/', publicRead: true, ...approval },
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

test('reports the startup binding and endpoint without promoting later requests', async () => {
  for (const mode of ['analyze', 'explicit']) {
    const { reports } = await compile(mode)
    const [first, refresh] = reports
    assert.equal(first.startupCandidate, true)
    assert.equal(first.binding, 'catalog')
    assert.equal(first.endpoint, '/api/catalog.json')
    assert.equal(refresh.startupCandidate, false)
    assert.equal(refresh.endpoint, undefined)
  }
})

test('unsupported requests do not expose URL parameters in the report', async () => {
  const { reports, script } = await compile(
    'analyze',
    "const user = fetch('/api/me.json?token=private')",
  )
  assert.equal(reports[0].startupCandidate, false)
  assert.equal(JSON.stringify(reports).includes('private'), false)
  assert.equal(script, undefined)
})

test('marker approval requires literal true on an eligible startup read', async () => {
  const read = (opts) =>
    "const items = fetch('/api/catalog.json', {credentials:'omit',redirect:'error'," + opts + '})'
  const marked = await compile('explicit', read('critical:true'), {})
  assert.equal(marked.reports[0].critical, true)
  assert.equal(marked.reports[0].decision, 'selected')
  assert.ok(marked.script)
  for (const opts of [
    '',
    'critical:false',
    'critical:enabled',
    'critical:1',
    'critical:true,method:"POST"',
    'critical:true,critical:false',
  ]) {
    assert.equal((await compile('explicit', read(opts), {})).script, undefined)
  }
  assert.equal(
    (await compile('explicit', read('critical:false'), { binding: 'items' })).script,
    undefined,
  )
  assert.ok((await compile('explicit', read(''), { binding: 'items' })).script)
  assert.equal(
    (await compile('explicit', read('critical:true'), { publicRead: false })).script,
    undefined,
  )
  assert.equal(
    (await compile('explicit', 'button.onclick=()=>{' + read('critical:true') + '}', {})).script,
    undefined,
  )
})

const batch = { requests: { maxConcurrent: 2 } }
const startup = (name, path = "'/api/items.json'") =>
  'const ' + name + '=fetch(' + path + ',{critical:true,credentials:"omit",redirect:"error"});'

test('bounded prefix preserves response ownership and leaves overflow native', async () => {
  const source =
    Array.from({ length: 100 }, (_, i) => startup('req' + i)).join('') +
    'document.querySelector("main").requests = [req0,req1]'
  const compiled = await compile('explicit', source, {}, batch)
  assert.equal(compiled.reports.filter((r) => r.decision === 'request-limit').length, 98)
  const app = simulate(compiled)
  assert.equal(app.calls.length, 2)
  app.calls[1].resolve(new Response('two', { status: 503 }))
  app.calls[0].resolve(new Response('one'))
  app.start()
  assert.equal(app.calls.length, 100)
  const [one, two] = await Promise.all(app.main.requests)
  assert.equal(two.status, 503)
  assert.deepEqual(await Promise.all([one.text(), two.text()]), ['one', 'two'])
})

test('a control-flow or unknown initializer boundary ends promotion', async () => {
  for (const boundary of [
    'sideEffect();',
    'if (flag) throw Error();',
    'const value = read();',
    startup('skip').replace('critical:true', 'critical:false'),
  ]) {
    const { reports } = await compile('explicit', startup('a') + boundary + startup('b'), {}, batch)
    assert.equal(reports.at(-1).decision, 'not-first-demand')
  }
})
test('exact endpoint approval allows a static template but rejects private or dynamic paths', async () => {
  const policy = { endpoints: ['/api/products'] }
  const code = "const resource='products';" + startup('a', '`/api/${resource}`')
  assert.equal((await compile('explicit', code, policy)).reports[0].decision, 'selected')
  for (const source of [
    code.replace("'products'", 'getUser()'),
    code.replace('products', 'private'),
    startup('a', "'/api/private.json'"),
    startup('a', "'/api/products'").replace('omit', 'include'),
  ]) {
    const result = await compile('explicit', source, policy)
    assert.equal(result.script, undefined)
    assert.ok(!JSON.stringify(result.reports).includes('private'))
  }
})
test('configuration bounds, disabled mode and missing strict entries', async () => {
  for (const maxConcurrent of [0, 9, 1.5, NaN, '2'])
    assert.throws(() => betterCSR({ requests: { maxConcurrent } }), /maxConcurrent/)
  for (const endpoints of [['//external'], ['/api/me?secret'], ['/api/../private'], true])
    assert.throws(() => betterCSR({ approve: { endpoints } }), /endpoints/)
  assert.equal((await compile('explicit', startup('a'), {}, { enabled: false })).script, undefined)
  await assert.rejects(
    compile('explicit', startup('a'), { entry: 'missing.ts' }, { strict: true }),
    /Approved entry/,
  )
})

test('approved literal options can be shared only across a pure startup prefix', async () => {
  const policy = { endpoints: ['/api/products'] }
  const code =
    "const options={critical:true,credentials:'omit',redirect:'error'};const a=fetch('/api/products',options);const b=fetch('/api/products',options)"
  const result = await compile('explicit', code, policy, batch)
  assert.deepEqual(
    result.reports.map((r) => r.decision),
    ['selected', 'selected'],
  )
  for (const unsafe of [
    code.replace('critical:true', 'critical:false'),
    code.replace('const a', 'options.credentials="include";const a'),
    code.replace('critical:true', '...other,critical:true'),
    code.replace('critical:true', 'get critical(){return true}'),
  ]) {
    assert.equal((await compile('explicit', unsafe, policy, batch)).script, undefined)
  }
})

test('non-callable registry collision falls back to the original Fetch', () => {
  const key = preview.script.match(/__better_csr_[a-f0-9]+/)[0]
  const app = simulate({ ...preview, script: 'globalThis.' + key + ' = {};' + preview.script })
  assert.equal(app.calls.length, 0)
  app.start()
  assert.equal(app.calls.length, 1)
})

test('identity variants never share a promoted read across an unsupported request boundary', async () => {
  const variants = [
    ...[
      'https://fixture.test/api/items.json',
      'https://other.test/api/items.json',
      'https://fixture.test:443/api/items.json',
      '/api/items.json?b=2&a=1',
      '/api/items.json?a=1&b=2',
      '/api/items.json?q=1&q=2',
      '/api/items.json?q=',
      '/api/items.json#section',
      '/api/%69tems.json',
      '/api/商品.json',
      '/api/items.json/',
    ].map((path) => startup('variant', JSON.stringify(path))),
    ...[
      'headers:{"Accept":"text/html"}',
      'headers:{"Authorization":"Bearer token"}',
      'cache:"reload"',
      'mode:"cors"',
      'integrity:"abc"',
      'referrerPolicy:"origin"',
      'method:"POST"',
      'method:"DELETE"',
      'method:"PATCH"',
      'method:"PUT"',
      'signal:controller.signal',
    ].map((option) => startup('variant').replace('critical:true', option + ',critical:true')),
    startup('variant').replace('omit', 'include'),
    startup('variant').replace('error', 'follow'),
    startup('variant', 'localStorage.url'),
    startup('variant', 'sessionStorage.url'),
    startup('variant', 'document.cookie'),
  ]
  for (const source of variants) {
    const result = await compile(
      'explicit',
      startup('first') + source + startup('third'),
      {},
      { requests: { maxConcurrent: 3 } },
    )
    assert.deepEqual(
      result.reports.map((row) => row.decision),
      ['selected', 'http-contract', 'not-first-demand'],
      source,
    )
    assert.ok(!result.html.includes('Bearer token'))
    assert.equal(result.reports[1].endpoint, undefined)
  }
})
test('path case is preserved across independent claims', async () => {
  const result = await compile(
    'explicit',
    startup('lower') + startup('upper', "'/api/Items.json'"),
    {},
    batch,
  )
  const app = simulate(result)
  assert.deepEqual(
    app.calls.map((call) => call.path),
    ['/api/items.json', '/api/Items.json'],
  )
  app.start()
  assert.equal(app.calls.length, 2)
})

const dynamicApproval = { route: '/products/:id', endpoints: ['/api/products/:id.json'] }
const productSource =
  "const id=location.pathname.split('/')[2];" + startup('product', '`/api/products/${id}.json`')
test('dynamic handoff binds only a verified numeric route segment', async () => {
  const result = await compile('explicit', productSource, dynamicApproval)
  assert.equal(result.reports[0].endpoint, '/api/products/:id.json')
  for (const route of ['/products/0', '/products/12', '/products/00042']) {
    const app = simulate(result, route)
    assert.equal(app.calls[0].path, '/api' + route + '.json')
    app.start()
    assert.equal(app.calls.length, 1)
  }
  for (const route of [
    '/products/',
    '/products/a',
    '/products/1/',
    '/products/1?q=1',
    '/products/1#x',
    '/products/%31',
    '/products/1%2F2',
    '/products/12345678901234567',
    '/orders/1',
  ]) {
    const app = simulate(result, route)
    assert.equal(app.calls.length, 0, route)
    app.start()
    assert.equal(app.calls.length, 1, route)
  }
})
test('dynamic compilation skips mismatched or untrusted URL sources', async () => {
  for (const source of [
    productSource.replace('[2]', '[1]'),
    productSource.replace("location.pathname.split('/')[2]", 'localStorage.id'),
    productSource.replace('/api/products/', '/api/stores/'),
    productSource.replace('${id}', ':id'),
    productSource + 'var location;',
    productSource.replace('omit', 'include'),
    productSource.replace('critical:true', 'critical:false'),
  ]) {
    assert.equal((await compile('explicit', source, dynamicApproval)).script, undefined, source)
  }
  for (const endpoints of [
    undefined,
    [],
    ['//outside/:id'],
    ['/api/name.json'],
    ['/api/name/:id?private'],
  ]) {
    assert.throws(
      () => betterCSR({ approve: { entry: 'main.js', ...dynamicApproval, endpoints } }),
      /Dynamic/,
    )
  }
})

test('stale HTML and a new application build never exchange responses', async () => {
  const next = await compile(
    'explicit',
    `const catalog = fetch('/api/next.json', {
    credentials: 'omit', redirect: 'error', critical: true
  }); document.querySelector('main').data = catalog`,
  )
  assert.ok(next.script)
  for (const [old, current] of [
    [preview, next],
    [next, preview],
  ]) {
    const app = simulate({ script: old.script, entry: current.entry })
    app.start()
    assert.deepEqual(
      app.calls.map((call) => call.path),
      old === preview
        ? ['/api/catalog.json', '/api/next.json']
        : ['/api/next.json', '/api/catalog.json'],
    )
    app.events.dispatchEvent(new Event('pagehide'))
    assert.equal(app.calls[0].options.signal.aborted, true)
    assert.equal(app.calls[1].options.signal, undefined)
  }
})

test('missing application asset leaves an unclaimed request revocable', () => {
  const app = simulate()
  assert.equal(app.calls.length, 1)
  app.events.dispatchEvent(new Event('pagehide'))
  assert.equal(app.calls[0].options.signal.aborted, true)
})

test('private markers and runtime authorization or consent gates stay application-owned', async () => {
  const policy = { endpoints: ['/api/items.json'] }
  for (const source of [
    startup('resource', "'/api/private.json'"),
    'await refreshToken();' + startup('resource'),
    'if (permissions.canRead) {' + startup('resource') + '}',
    'if (consent.granted) {' + startup('resource') + '}',
    'if (locale === "fr") {' + startup('resource') + '}',
    'if (currentTenant === "store") {' + startup('resource') + '}',
  ]) {
    const result = await compile('explicit', source, policy)
    assert.equal(result.script, undefined, source)
    assert.match(result.entry, /fetch\(/)
    assert.doesNotMatch(
      JSON.stringify(result.reports) + result.html,
      /private\.json|refreshToken|currentTenant/,
    )
  }
})

test('a mismatched handoff key cannot supply data even at the same URL', () => {
  const oldScript = preview.script.replace(/__better_csr_\w+/, '__better_csr_previous')
  assert.notEqual(oldScript, preview.script)
  const app = simulate({ script: oldScript, entry: preview.entry })
  try {
    app.start()
    assert.equal(app.calls.length, 2)
    assert.equal(app.calls[0].path, app.calls[1].path)
    assert.equal(app.calls[1].options.signal, undefined)
  } finally {
    app.events.dispatchEvent(new Event('pagehide'))
  }
  assert.equal(app.calls[0].options.signal.aborted, true)
})

test('permission, locale, interaction and signal dependent reads never launch', async () => {
  const request = "fetch('/api/catalog.json',{critical:true,credentials:'omit',redirect:'error'})"
  for (const source of [
    'const catalog=navigator.permissions.query({name:"geolocation"}).then(()=>' + request + ')',
    'const catalog=navigator.language==="en" && ' + request,
    'const catalog=()=>' + request,
    'const catalog=' + request.replace('critical:true', 'critical:true,signal:controller.signal'),
    'const catalog=' + request + ';function fetch(){return null}',
    'const catalog=' + request + ';const globalThis={}',
    'const catalog=fetch?.' + request.slice(5),
    'throw Error("boot");const catalog=' + request,
  ]) {
    const result = await compile('explicit', source)
    assert.equal(result.script, undefined, source)
    await assert.rejects(compile('explicit', source, { binding: 'catalog' }, { strict: true }))
  }
})
