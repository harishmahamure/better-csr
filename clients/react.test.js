import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build } from 'vite'
import betterCSR from '../vite.js'

async function promoted(root, change = (code) => code, transformIndexHtml = (html) => html) {
  const { output } = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    build: { write: false },
    plugins: [
      {
        name: 'variation',
        transform(code, id) {
          if (id.endsWith('/main.js')) return change(code)
        },
        transformIndexHtml,
      },
      betterCSR({
        mode: 'explicit',
        adapters: { react: true },
        approve: { entry: 'main.js', route: '/', publicRead: true },
      }),
    ],
  })
  return output.find((item) => item.fileName === 'index.html').source.includes('__better_csr_')
}
test('StrictMode fixtures resolve the intended React and DOM versions', async () => {
  for (const [root, folder, version] of [
    ['react18-example', 'react18-example', '18.3.1'],
    ['clients/strict', 'clients', '19.3.0'],
  ]) {
    for (const dep of ['react', 'react-dom']) {
      const info = JSON.parse(
        readFileSync(folder + '/node_modules/' + dep + '/package.json', 'utf8'),
      )
      assert.equal(info.version, version)
    }
    assert.ok(await promoted(root))
  }
})
test('guarded or ambiguous StrictMode trees and missing or duplicate mounts stay native', async () => {
  const root = 'clients/strict'
  for (const change of [
    (code) => code.replace('createElement(App)', 'enabled && createElement(App)'),
    (code) => code.replace('createElement(App)', 'createElement(App), createElement(App)'),
    (code) => code.replace('const catalog =', 'if (!allowed) return; const catalog ='),
    (code) => code.replace("getElementById('catalog')", 'getElementById(container)'),
    (code) => code.replace('function App()', 'function App(props)'),
  ]) {
    assert.equal(await promoted(root, change), false)
  }
  for (const change of [
    (html) => html.replace('id="catalog"', 'id="elsewhere"'),
    (html) => html.replace('</main>', '</main><div id="catalog"></div>'),
  ]) {
    assert.equal(await promoted(root, undefined, change), false)
  }
})

test('development React builds retain native effect ownership', async () => {
  const previous = process.env.NODE_ENV
  try {
    process.env.NODE_ENV = 'development'
    assert.equal(await promoted('clients/strict'), false)
    assert.equal(await promoted('react18-example'), false)
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previous
  }
})

test('unsupported render trees remain native on both React versions', async () => {
  for (const root of ['clients/strict', 'react18-example']) {
    for (const tree of [
      'createElement(Suspense,null,createElement(App))',
      'createElement(Boundary,null,createElement(App))',
      'createElement(lazy(()=>Promise.resolve({default:App})))',
      'createElement(Provider,null,createElement(Provider,null,createElement(App)))',
      'pending ? null : createElement(App)',
    ]) {
      assert.equal(
        await promoted(root, (code) => code.replace('createElement(App)', tree)),
        false,
        tree,
      )
    }
    assert.equal(
      await promoted(root, (code) => code.replaceAll('createRoot', 'hydrateRoot')),
      false,
    )
  }
})

test('unknown React DOM releases do not qualify for handoff', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'csr-dom-'))
  try {
    const file = join(dir, 'package.json')
    writeFileSync(file, JSON.stringify({ name: 'react-dom', version: '20.0.0' }))
    const { output } = await build({
      root: 'clients/strict',
      configFile: false,
      logLevel: 'silent',
      build: { write: false },
      plugins: [
        {
          name: 'unknown-dom',
          enforce: 'pre',
          resolveId(id) {
            if (id === 'react-dom/package.json') return file
          },
        },
        betterCSR({
          mode: 'explicit',
          adapters: { react: true },
          approve: { entry: 'main.js', route: '/', publicRead: true },
        }),
      ],
    })
    assert.ok(!output.find((o) => o.fileName === 'index.html').source.includes('__better_csr_'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
