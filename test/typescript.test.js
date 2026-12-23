import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { build } from 'vite'
import betterCSR from '../vite.js'

async function compile(files, entry = 'main.ts', template, plugins = []) {
  const root = mkdtempSync(join(tmpdir(), 'better-csr-ts-'))
  try {
    writeFileSync(
      join(root, 'index.html'),
      template ?? '<script type="module" src="/main.ts"></script>',
    )
    for (const [file, source] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), source)
    }
    const reports = []
    const { output } = await build({
      root,
      resolve: { alias: { '@': root } },
      configFile: false,
      logLevel: 'silent',
      build: { write: false },
      plugins: [
        ...plugins,
        betterCSR({
          mode: 'explicit',
          approve: { entry, route: '/', publicRead: true },
          onReport: (row) => reports.push(row),
        }),
      ],
    })
    const html = output.find((item) => item.fileName === 'index.html').source
    return { reports, html, launched: html.includes('__better_csr_') }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
const read = "fetch('/api/items.json',{critical:true,credentials:'omit',redirect:'error'} as const)"
test('TypeScript startup requests require a matching entry and marker', async () => {
  const source = 'const items: Promise<Response> = ' + read
  const result = await compile({ 'main.ts': source })
  assert.equal(result.launched, true)
  assert.equal(result.reports[0].entry, 'main.ts')
  assert.equal((await compile({ 'main.ts': source }, 'main.js')).launched, false)
  assert.equal(
    (await compile({ 'main.ts': source.replace('critical:true', 'critical:false') })).launched,
    false,
  )
})
test('a typed sibling service can provide the marked request', async () => {
  const result = await compile({
    'main.ts': "import {list} from './list.ts'; const items: Promise<Response> = list()",
    'list.ts': 'export function list(): Promise<Response> {return ' + read + '}',
  })
  assert.equal(result.launched, true)
})

test('nested deployments retain root API paths and map the original TypeScript', async () => {
  for (const route of ['/store/', '/']) {
    const { output } = await build({
      root: 'parallel',
      configFile: false,
      logLevel: 'silent',
      base: '/store/',
      build: { write: false, sourcemap: true },
      plugins: [
        betterCSR({
          mode: 'explicit',
          approve: { entry: 'src/start.ts', route, publicRead: true },
          requests: { maxConcurrent: 2 },
        }),
      ],
    })
    const html = output.find((f) => f.fileName === 'index.html').source
    assert.equal(html.includes('__better_csr_'), route === '/store/')
    assert.match(html, /src="\/store\/assets\//)
    if (route === '/store/') assert.match(html, /\/api\/stores.json/)
    const map = JSON.parse(output.find((f) => f.fileName.endsWith('.js.map')).source)
    assert.ok(map.sources.some((name) => name.endsWith('src/start.ts')))
    assert.ok(map.sourcesContent.some((text) => text?.includes('Promise<Response>')))
  }
})

test('main and index entries accept quoted module attributes in either order', async () => {
  for (const ext of ['js', 'jsx', 'ts', 'tsx'])
    for (const base of ['main', 'index']) {
      const name = base + '.' + ext
      const files = { [name]: 'const items=' + read.replace(' as const', '') }
      const html = "<script src = '/" + name + "'\n type='module' > </script>"
      assert.equal((await compile(files, name, html)).launched, true, name)
    }
  const files = { 'main.ts': 'const items=' + read }
  for (const attr of ['async', 'defer', 'data-test="hi"', 'src="/other.ts"']) {
    assert.equal(
      (
        await compile(
          files,
          'main.ts',
          '<script type="module" src="/main.ts" ' + attr + '></script>',
        )
      ).launched,
      false,
    )
  }
})

test('local service follows aliases, explicit re-exports, and default or arrow exports', async () => {
  for (const [declaration, forward] of [
    ['export default function load(){return ' + read + '}', 'default'],
    ['export default () => ' + read, 'default'],
    ['export const load=()=>' + read, 'load'],
    ['export function load(){return ' + read + '}', 'load'],
  ]) {
    const result = await compile({
      'main.ts': "import request from '@/services';const data=request()",
      'services/index.ts': 'export {' + forward + ' as default} from "./catalog"',
      'services/catalog.ts': declaration,
    })
    assert.equal(result.launched, true, declaration)
    assert.equal(result.reports[0].endpoint, '/api/items.json')
  }
})
test('service boundaries reject side effects, shadowing, excessive depth and changed contracts', async () => {
  const files = {
    'main.ts': "import request from './service';const data=request()",
    'service.ts': 'export default () => ' + read,
  }
  for (const source of [
    'sideEffect();' + files['service.ts'],
    'export default function fetch(){return ' + read + '}',
    'export default (user)=>' + read,
    'export default ()=>{if(allowed)return ' + read + '}',
    'export default async ()=>' + read,
  ]) {
    assert.equal((await compile({ ...files, 'service.ts': source })).launched, false, source)
  }
  const changed = await compile(files, 'main.ts', undefined, [
    {
      name: 'change-service',
      transform(code, id) {
        if (id.endsWith('/service.ts')) return code.replace('/api/items.json', '/api/other.json')
      },
    },
  ])
  assert.equal(changed.launched, false)
  const chain = { ...files, 'service.ts': 'export {default} from "./step1"' }
  for (let i = 1; i < 4; i++)
    chain['step' + i + '.ts'] = 'export {default} from "./step' + (i + 1) + '"'
  chain['step4.ts'] = files['service.ts']
  assert.equal((await compile(chain)).launched, false)
})

test('HTML admission preserves native hints and skips competing scripts', async () => {
  const files = { 'main.ts': 'const items=' + read, 'other.ts': 'console.log(1)' }
  const entry = '<script type="module" src="/main.ts"></script>'
  for (const [prefix, allowed] of [
    ['', true],
    ['<html><head><title>Minified</title></head><body>', true],
    ['<script>window.setup=true</script>', false],
    ['<script type="module" src="/other.ts"></script>', false],
    ['<script src="/setup.js"></script>', false],
    ['<link rel="preload" href="/font.woff2" as="font">', true],
    ['<link rel="preload" href="/api/items.json" as=fetch>', false],
  ]) {
    const result = await compile(files, 'main.ts', prefix + entry)
    assert.equal(result.launched, allowed, prefix)
    if (prefix.startsWith('<link')) assert.match(result.html, /rel="preload"/)
  }
})

test('relative and CDN deployment bases retain native entry resolution', async () => {
  for (const base of ['./', 'https://cdn.example.test/assets/']) {
    const { output } = await build({
      root: 'example',
      configFile: false,
      logLevel: 'silent',
      base,
      build: { write: false },
      plugins: [
        betterCSR({
          mode: 'explicit',
          approve: { entry: 'main.js', route: '/', publicRead: true },
        }),
      ],
    })
    const html = output.find((file) => file.fileName === 'index.html').source
    assert.doesNotMatch(html, /__better_csr_/)
    assert.ok(html.includes('src="' + base + 'assets/'))
  }
})

test('Vite nonce placeholder covers the launcher and the owning module', async () => {
  const { output } = await build({
    root: 'example',
    configFile: false,
    logLevel: 'silent',
    html: { cspNonce: '__NONCE__' },
    build: { write: false },
    plugins: [
      betterCSR({ mode: 'explicit', approve: { entry: 'main.js', route: '/', publicRead: true } }),
    ],
  })
  const html = output.find((file) => file.fileName === 'index.html').source
  assert.match(html, /__better_csr_/)
  const tags = html.match(/<script\b[^>]*>/g)
  assert.equal(tags.length, 2)
  for (const tag of tags) assert.match(tag, / nonce="__NONCE__"/)
})
