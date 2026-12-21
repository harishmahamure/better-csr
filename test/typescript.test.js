import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import betterCSR from '../vite.js'

async function compile(files, entry = 'main.ts') {
  const root = mkdtempSync(join(tmpdir(), 'better-csr-ts-'))
  try {
    writeFileSync(join(root, 'index.html'), '<script type="module" src="/main.ts"></script>')
    for (const [file, source] of Object.entries(files)) writeFileSync(join(root, file), source)
    const reports = []
    const { output } = await build({
      root,
      configFile: false,
      logLevel: 'silent',
      build: { write: false },
      plugins: [
        betterCSR({
          mode: 'explicit',
          approve: { entry, route: '/', publicRead: true },
          onReport: (row) => reports.push(row),
        }),
      ],
    })
    const html = output.find((item) => item.fileName === 'index.html').source
    return { reports, launched: html.includes('__better_csr_') }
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
