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
  // Exercise public ESM exports in a separate process with no fixture peers or DOM.
  const smoke = [
    "import assert from 'node:assert/strict'",
    "import plugin from '" + pkg.name + "'",
    "import vite from '" + pkg.name + "/vite'",
    "import { createRequestGraph } from '" + pkg.name + "/requests'",
    'assert.equal(plugin, vite)',
    'let calls=0',
    'const graph=createRequestGraph({task:{run(){return ++calls}}})',
    "assert.deepEqual(await Promise.all([graph.read('task'),graph.read('task')]),[1,1])",
    'graph.dispose()',
  ].join('\n')
  execFileSync(process.execPath, ['--input-type=module', '-e', smoke], {
    cwd: app,
    stdio: 'inherit',
  })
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
    assert.equal(html.includes('id="directory-intro"'), mode === 'production')
  }
  // Resolve the published types in an isolated consumer, without workspace aliases.
  for (const name of ['vite', 'axios', '@types', '@tanstack']) {
    symlinkSync(resolve('node_modules', name), join(app, 'node_modules', name), 'junction')
  }
  cpSync('react-example/critical.css', join(app, 'critical.css'))
  cpSync('test/types.ts', join(app, 'types.ts'))
  cpSync('react-example/typescript', join(app, 'typed'), {
    recursive: true,
    filter: (file) => !file.endsWith('/dist'),
  })
  const examples = {
    'react-query': { react: true, query: true },
    effect: { react: true },
    fetch: {},
    query: { query: true },
    axios: { axios: true },
    configured: { axios: true },
    service: {},
  }
  // Exercise the exact TypeScript snippets readers copy from the README.
  const snippets = readFileSync('README.md', 'utf8')
    .split('```')
    .filter((block) => /^tsx?\n/.test(block))
  const config = snippets.find((block) => block.includes('export default defineConfig')).slice(3)
  for (const [name, adapters] of Object.entries(examples)) {
    const folder = join(app, 'examples', name)
    mkdirSync(folder, { recursive: true })
    const entry = adapters.react ? 'main.tsx' : 'main.ts'
    for (const block of snippets) {
      const [, file] = block.match(/^tsx?\n\/\/ ([\w/-]+\.tsx?)\n/) ?? []
      if (file?.startsWith(name + '/'))
        writeFileSync(join(app, 'examples', file), block.slice(block.indexOf('\n') + 1))
    }
    writeFileSync(
      join(folder, 'index.html'),
      `<main></main><script type="module" src="/${entry}"></script>`,
    )
    writeFileSync(
      join(folder, 'vite.config.ts'),
      config
        .replace("'main.tsx'", JSON.stringify(entry))
        .replace('{ react: true, query: true }', JSON.stringify(adapters))
        .replace('strict: true,', 'strict: true, moduleBudget: 32768,'),
    )
    const { output } = await build({ root: folder, logLevel: 'silent', build: { write: false } })
    assert.ok(
      output.find((item) => item.fileName === 'index.html').source.includes('__better_csr_'),
      name,
    )
  }
  const { compilerOptions } = JSON.parse(readFileSync('tsconfig.json', 'utf8'))
  delete compilerOptions.paths
  writeFileSync(
    join(app, 'tsconfig.json'),
    JSON.stringify({ compilerOptions, include: ['types.ts', 'typed', 'examples'] }),
  )
  execFileSync(process.execPath, [resolve('node_modules/typescript/bin/tsc'), '--noEmit'], {
    cwd: app,
    stdio: 'inherit',
  })
  const typed = await build({
    root: join(app, 'typed'),
    logLevel: 'silent',
    build: { write: false },
  })
  assert.ok(
    typed.output.find((item) => item.fileName === 'index.html').source.includes('__better_csr_'),
  )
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
