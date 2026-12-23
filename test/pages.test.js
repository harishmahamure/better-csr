import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import betterCSR from '../vite.js'
import config, { pages } from '../multi-page/vite.config.js'

async function compile(rules, options = {}, plugins = []) {
  let manifest
  const { output } = await build({
    root: 'multi-page',
    configFile: false,
    logLevel: 'silent',
    build: { ...config({ mode: 'production' }).build, write: false },
    plugins: [
      ...plugins,
      betterCSR({
        pages: rules,
        mode: 'explicit',
        strict: true,
        onManifest: (value) => {
          manifest = value
        },
        ...options,
      }),
    ],
  })
  return {
    manifest,
    html: Object.fromEntries(
      output.filter((o) => o.fileName.endsWith('.html')).map((o) => [o.fileName, o.source]),
    ),
  }
}
test('page order does not change output or leak requests between HTML documents', async () => {
  const result = await compile(pages)
  assert.deepEqual(result, await compile([...pages].reverse()))
  assert.deepEqual(result.manifest, {
    version: 1,
    routes: pages.map(({ html, entry, route, endpoints }) => ({
      html,
      entry,
      route,
      requests: endpoints,
    })),
  })
  for (const { html, endpoints } of pages) {
    assert.ok(result.html[html].includes(endpoints[0]))
    assert.equal(result.html[html].match(/__better_csr_/g).length, 1)
  }
  assert.doesNotMatch(result.html['other.html'], /__better_csr_/)
})
test('page denial and request budgets are local to one document', async () => {
  const extra = {
    name: 'extra',
    transform(code, id) {
      if (id.endsWith('/home.js') || id.endsWith('/stores/main.js'))
        return (
          "const extra=fetch('/api/extra.json',{critical:true,credentials:'omit',redirect:'error'});" +
          code
        )
    },
  }
  const rules = pages.map((rule, i) => ({
    ...rule,
    maxConcurrent: i + 1,
    endpoints: [...rule.endpoints, '/api/extra.json'],
  }))
  const result = await compile(rules, {}, [extra])
  assert.deepEqual(
    result.manifest.routes.map((row) => row.requests),
    [['/api/extra.json'], ['/api/extra.json', '/api/stores.json']],
  )
  const denied = [pages[0], { ...pages[1], endpoints: [] }]
  await assert.rejects(compile(denied), /not eligible/)
  const partial = await compile(denied, { strict: false })
  assert.equal(partial.manifest.routes.length, 1)
  assert.doesNotMatch(partial.html['stores/index.html'], /__better_csr_/)
})
test('invalid or ambiguous page policies fail before a build', () => {
  assert.throws(() => betterCSR({ pages, approve: pages[0] }), /either/)
  for (const field of ['html', 'entry', 'route'])
    assert.throws(
      () => betterCSR({ pages: [pages[0], { ...pages[1], [field]: pages[0][field] }] }),
      /unique/,
    )
  for (const patch of [
    { html: '../outside.html' },
    { entry: '../other.js' },
    { route: '//external' },
    { route: '/user?secret' },
    { maxConcurrent: 9 },
  ]) {
    assert.throws(() => betterCSR({ pages: [{ ...pages[0], ...patch }] }))
  }
})
test('strict builds check every approved input and the final HTML', async () => {
  await assert.rejects(
    compile([
      ...pages,
      { ...pages[0], entry: 'missing.js', html: 'missing.html', route: '/missing' },
    ]),
    /not found/,
  )
  await assert.rejects(
    compile(pages, {}, [
      {
        name: 'strip',
        transformIndexHtml: {
          order: 'post',
          handler(html) {
            return html.replace(/<script>.*?<\/script>/s, '')
          },
        },
      },
    ]),
    /Missing Better CSR bootstrap/,
  )
})

test('a late HTML hook cannot leave early fetches without an owning script', async () => {
  const strip = {
    name: 'late-removal',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return html.replace(/<script type="module"[^>]*><\/script>/g, '')
      },
    },
  }
  await assert.rejects(compile(pages, {}, [strip]), /Approved module missing/)
  const result = await compile(pages, { strict: false }, [strip])
  assert.deepEqual(result.manifest.routes, [])
  assert.ok(Object.values(result.html).every((html) => !html.includes('__better_csr_')))
})

test('static pages cannot overlap a dynamic page with numeric IDs', () => {
  const dynamic = { ...pages[0], route: '/items/:id', endpoints: ['/api/items/:id'] }
  const fixed = { ...pages[1], route: '/items/42' }
  for (const rules of [
    [dynamic, fixed],
    [fixed, dynamic],
  ])
    assert.throws(() => betterCSR({ pages: rules }), /Overlapping/)
})

test('late HTML changes cannot hide the module or preload a second fetch', async () => {
  for (const wrap of [
    (tag) => '<script src="/setup.js"></script>' + tag,
    (tag) => '<noscript>' + tag + '</noscript>',
    (tag) => '<template>' + tag + '</template>',
    (tag) => '<!--' + tag + '-->',
    (tag) => '<link rel="preload" as="fetch" href="/api/products.json">' + tag,
  ]) {
    const plugin = {
      name: 'generated-document',
      transformIndexHtml: {
        order: 'post',
        handler(html) {
          return html.replace(/<script type="module"[^>]*><\/script>/, wrap)
        },
      },
    }
    const result = await compile(pages, { strict: false }, [plugin])
    assert.deepEqual(result.manifest.routes, [])
    assert.ok(Object.values(result.html).every((html) => !html.includes('__better_csr_')))
    await assert.rejects(compile(pages, {}, [plugin]), /Approved module missing/)
  }
})

test('duplicate explicit plugins leave at most one bootstrap per page', async () => {
  const result = await compile(pages, { strict: false }, [betterCSR({ mode: 'explicit', pages })])
  for (const { html } of pages) assert.equal(result.html[html].match(/__better_csr_/g)?.length, 1)
})

test('changed inline request cannot bypass approval after HTML transforms', async () => {
  const plugin = {
    name: 'rewrite',
    transformIndexHtml: { order: 'post', handler: (html) => html.replaceAll('/api/', '/private/') },
  }
  const result = await compile(pages, { strict: false }, [plugin])
  assert.deepEqual(result.manifest.routes, [])
  assert.ok(Object.values(result.html).every((html) => !html.includes('__better_csr_')))
  await assert.rejects(compile(pages, {}, [plugin]), /Missing Better CSR bootstrap/)
})
