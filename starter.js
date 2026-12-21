#!/usr/bin/env node
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const react = args[0] === '--react'
if (react) args.shift()
const target = args[0] ?? 'better-csr-example'
if (args.length > 1 || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(target)) {
  console.error('Usage: better-csr-example [--react] [new-folder-name]')
  process.exit(1)
}

const root = resolve(target)
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)))
const template = react ? 'react-example/' : 'example/'
try {
  mkdirSync(root)
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.error('Choose a new folder. Existing files were left untouched.')
  process.exit(1)
}
mkdirSync(join(root, 'public/api'), { recursive: true })
for (const file of pkg.files.filter((path) => path.startsWith(template))) {
  copyFileSync(new URL(file, import.meta.url), join(root, file.slice(template.length)))
}
const manifest = join(root, 'package.json')
if (react) {
  console.log('Created ' + target + '. Install dependencies there and run npm run live.')
} else {
  const scripts = {}
  for (const mode of ['off', 'analyze', 'explicit']) {
    scripts['build:' + mode] =
      'vite build --mode ' + (mode === 'off' ? 'baseline' : mode) + ' --outDir dist/' + mode
    scripts['preview:' + mode] = 'vite preview --outDir dist/' + mode
  }
  writeFileSync(
    manifest,
    JSON.stringify({ private: true, type: 'module', scripts }, null, 2) + '\n',
  )
  console.log('Created ' + target + '. Uses Vite and better-csr from the parent project.')
}
