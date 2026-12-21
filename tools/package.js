import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  symlinkSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { build } from 'vite'

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const output = resolve('artifacts')
mkdirSync(output, { recursive: true })
const sandbox = mkdtempSync(join(tmpdir(), 'better-csr-'))
const pkg = JSON.parse(readFileSync('package.json'))
if (process.env.BETTER_CSR_RELEASE_VERSION) pkg.version = process.env.BETTER_CSR_RELEASE_VERSION
const run = (cwd, args) =>
  execFileSync(npm, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, npm_config_cache: join(sandbox, 'cache') },
  })
try {
  const stage = join(sandbox, 'package')
  const app = join(sandbox, 'consumer')
  mkdirSync(stage)
  mkdirSync(app)
  const files = [...pkg.files, 'README.md', 'LICENSE']
  for (const file of files) cpSync(resolve(file), join(stage, file))
  const template = join(stage, 'react-example/package.json')
  const react = JSON.parse(readFileSync(template, 'utf8'))
  react.devDependencies[pkg.name] = pkg.version
  writeFileSync(template, JSON.stringify(react, null, 2) + '\n')
  // Resolve source-only links from the npm README against GitHub.
  const readme = join(stage, 'README.md')
  const repo = pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '')
  writeFileSync(
    readme,
    readFileSync(readme, 'utf8').replace(
      /\]\(([^:)]+)\)/g,
      (_, path) =>
        '](' + repo + (path.endsWith('/') ? '/tree/master/' : '/blob/master/') + path + ')',
    ),
  )
  // The repository stays private. Only the allowlisted distribution is packable for release.
  assert.equal(pkg.private, true)
  const manifest = { ...pkg }
  delete manifest.private
  delete manifest.scripts
  delete manifest.devDependencies
  writeFileSync(join(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
  const [packed] = JSON.parse(run(stage, ['pack', '--json', '--offline', '--ignore-scripts']))
  assert.deepEqual(packed.files.map((f) => f.path).sort(), [...files, 'package.json'].sort())
  const tarball = join(sandbox, 'package', packed.filename)
  const integrity = 'sha512-' + createHash('sha512').update(readFileSync(tarball)).digest('base64')
  assert.equal(integrity, packed.integrity)
  writeFileSync(join(app, 'package.json'), '{"private":true,"type":"module"}')
  run(app, [
    'install',
    '--save-dev',
    '--offline',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    tarball,
  ])
  const consumer = JSON.parse(readFileSync(join(app, 'package.json')))
  assert.ok(consumer.devDependencies[pkg.name])
  assert.equal(consumer.dependencies, undefined)
  const installed = JSON.parse(run(app, ['ls', '--all', '--json', '--offline']))
  assert.deepEqual(Object.keys(installed.dependencies), [pkg.name])
  assert.equal(installed.dependencies[pkg.name].dependencies, undefined)
  const starter = join(app, 'node_modules', pkg.name, 'starter.js')
  const bin = join(app, 'node_modules/.bin/better-csr-example')
  if (process.platform === 'win32') execFileSync(process.execPath, [starter, 'shop'], { cwd: app })
  else execFileSync(bin, ['shop'], { cwd: app })
  assert.throws(() =>
    execFileSync(process.execPath, [starter, 'shop'], {
      cwd: app,
      stdio: 'pipe',
    }),
  )
  const shop = join(app, 'shop')
  const builds = {}
  for (const mode of ['off', 'analyze', 'explicit']) {
    const { output } = await build({
      root: shop,
      mode: mode === 'off' ? 'baseline' : mode,
      build: { write: false },
      logLevel: 'silent',
    })
    builds[mode] = Object.fromEntries(output.map((f) => [f.fileName, f.code ?? f.source]))
  }
  assert.deepEqual(builds.off, builds.analyze)
  assert.ok(!builds.off['index.html'].includes('__better_csr_'))
  assert.ok(builds.explicit['index.html'].includes('__better_csr_'))
  assert.deepEqual(readFileSync(join(shop, 'main.js')), readFileSync('example/main.js'))
  // Verify the React starter against the packed plugin, without registry access.
  execFileSync(process.execPath, [starter, '--react', 'directory'], { cwd: app })
  const directory = join(app, 'directory')
  const reactManifest = JSON.parse(readFileSync(join(directory, 'package.json')))
  assert.equal(reactManifest.devDependencies[pkg.name], pkg.version)
  for (const dependency of ['react', 'react-dom']) {
    symlinkSync(
      resolve('react-example/node_modules', dependency),
      join(app, 'node_modules', dependency),
      'junction',
    )
  }
  for (const mode of ['baseline', 'production']) {
    const { output: assets } = await build({
      root: directory,
      mode,
      logLevel: 'silent',
      build: { write: false },
    })
    const html = assets.find((asset) => asset.fileName === 'index.html').source
    assert.equal(html.includes('__better_csr_'), mode === 'production')
    assert.equal(html.includes('id="aq-loader"'), mode === 'production')
  }
  cpSync(tarball, join(output, packed.filename))
  writeFileSync(
    join(output, 'package-report.json'),
    JSON.stringify(
      {
        name: pkg.name,
        version: pkg.version,
        integrity,
        filename: packed.filename,
        bytes: packed.size,
        files: packed.files.map((f) => f.path),
        builds: Object.keys(builds),
        reactBuilds: ['baseline', 'production'],
      },
      null,
      2,
    ) + '\n',
  )
  console.log('Offline consumer passed for', packed.filename, packed.size, 'bytes')
} finally {
  rmSync(sandbox, { recursive: true, force: true })
}
