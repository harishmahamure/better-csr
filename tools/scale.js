import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import betterCSR from '../vite.js'
const samples = []
for (const count of [10, 100, 1000, 10000]) {
  const pages = Array.from({ length: count }, (_, i) => ({
    html: i + '.html',
    entry: i + '.js',
    route: '/' + i,
    publicRead: true,
  }))
  for (let trial = 0; trial < 30; trial++) {
    const before = process.memoryUsage().heapUsed
    const start = performance.now()
    betterCSR({ mode: 'explicit', pages })
    samples.push({
      count,
      trial,
      ms: performance.now() - start,
      heapDelta: process.memoryUsage().heapUsed - before,
    })
  }
}
mkdirSync('artifacts', { recursive: true })
writeFileSync('artifacts/routes.json', JSON.stringify(samples))

// Exercise real Vite transforms in addition to rule construction.
const root = mkdtempSync(join(tmpdir(), 'better-csr-scale-'))
try {
  const input = []
  const pages = []
  for (let i = 0; i < 100; i++) {
    const entry = i + '.js',
      html = i + '.html'
    input.push(join(root, html))
    pages.push({ entry, html, publicRead: true, route: '/' + i })
    writeFileSync(
      join(root, html),
      '<html><head></head><body>' +
        (i === 0 ? 'x'.repeat(1024 * 1024) : '') +
        '<script type="module" src="/' +
        entry +
        '"></script></body></html>',
    )
    writeFileSync(
      join(root, entry),
      "const task=fetch('/api/page" +
        i +
        ".json',{critical:true,credentials:'omit',redirect:'error'});task.catch(console.error)",
    )
  }
  const graph = join(root, 'graph.js')
  input.push(graph)
  writeFileSync(
    graph,
    Array.from({ length: 1000 }, (_, i) => "import './leaf" + i + ".js'").join('\n'),
  )
  for (let i = 0; i < 1000; i++)
    writeFileSync(join(root, 'leaf' + i + '.js'), 'console.log(' + i + ')')
  let manifest
  const start = performance.now()
  const { output } = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    build: { write: false, rollupOptions: { input } },
    plugins: [
      betterCSR({
        mode: 'explicit',
        strict: true,
        pages,
        onManifest: (m) => {
          manifest = m
        },
      }),
    ],
  })
  assert.equal(manifest.routes.length, 100)
  assert.equal(
    output.filter((o) => o.fileName.endsWith('.html') && o.source.includes('__better_csr_')).length,
    100,
  )
  writeFileSync(
    'artifacts/scale-build.json',
    JSON.stringify({ ms: performance.now() - start, manifest, rss: process.memoryUsage().rss }),
  )
} finally {
  rmSync(root, { recursive: true, force: true })
}
