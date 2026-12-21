import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [action = '', flag, ...extra] = process.argv.slice(2)
const bump = ['patch', 'minor', 'major'].includes(action)
if (
  (!bump && !['', '--push', '--publish-npm'].includes(action)) ||
  (flag !== undefined && flag !== '--dry-run') ||
  extra.length
) {
  throw new Error('Use npm run deploy, publish:npm or release:patch/minor/major. See RELEASE.md.')
}
const dryRun = flag === '--dry-run' || process.env.npm_config_dry_run === 'true'
const publish = !dryRun && (bump || action === '--publish-npm')
const push = !dryRun && (bump || action === '--push')
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const remote = 'origin'
const releaseBranch = 'master'
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' })

function cleanReleaseBranch() {
  const branch = git('branch', '--show-current')
  if (branch !== releaseBranch) {
    throw new Error(
      `Release requires ${releaseBranch}. Current branch is ${branch || 'detached HEAD'}.`,
    )
  }
  if (git('status', '--porcelain')) {
    throw new Error(
      'Uncommitted changes detected. Review git status and commit your changes first.',
    )
  }
  return git('rev-parse', '--verify', 'HEAD')
}

// Let npm calculate the next version without touching the working tree.
function nextVersion() {
  const cwd = mkdtempSync(join(tmpdir(), 'better-csr-version-'))
  try {
    copyFileSync('package.json', join(cwd, 'package.json'))
    execFileSync(
      npm,
      ['version', action, '--no-git-tag-version', '--ignore-scripts', '--offline'],
      { cwd },
    )
    return JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).version
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

const commit = push && cleanReleaseBranch()
const version = bump ? nextVersion() : pkg.version
const tag = version.includes('-') ? 'next' : 'latest'
const gitTag = 'v' + version
if (push && bump && git('tag', '--list', gitTag)) throw new Error('Tag already exists: ' + gitTag)

console.log('Checking ' + pkg.name + '@' + version + ' for npm tag ' + tag)
run(npm, ['run', 'check'])
execFileSync(npm, ['run', 'release:check'], {
  stdio: 'inherit',
  env: { ...process.env, BETTER_CSR_RELEASE_VERSION: version },
})

const report = JSON.parse(readFileSync('artifacts/package-report.json', 'utf8'))
const tarball = './artifacts/' + report.filename
const publishArgs = [
  'publish',
  tarball,
  '--ignore-scripts',
  '--tag',
  tag,
  '--access',
  'public',
  '--registry',
  pkg.publishConfig.registry,
]
run(npm, [...publishArgs, '--dry-run', '--offline'])

function verifyTarball() {
  const integrity = 'sha512-' + createHash('sha512').update(readFileSync(tarball)).digest('base64')
  if (report.name !== pkg.name || report.version !== version || report.integrity !== integrity) {
    throw new Error('Tarball does not match the verified release report.')
  }
}
verifyTarball()
if (push) {
  if (cleanReleaseBranch() !== commit) throw new Error('HEAD changed during release checks.')
  if (bump) {
    run(npm, ['whoami', '--registry', pkg.publishConfig.registry])
    run(npm, ['version', version, '--no-git-tag-version', '--ignore-scripts'])
    const path = 'react-example/package-lock.json'
    const lock = JSON.parse(readFileSync(path, 'utf8'))
    lock.packages['..'].version = version
    writeFileSync(path, JSON.stringify(lock, null, 2) + '\n')
    run('git', [
      'commit',
      '-m',
      'Release ' + gitTag,
      '--',
      'package.json',
      'package-lock.json',
      path,
    ])
    const release = cleanReleaseBranch()
    run('git', ['tag', '-a', gitTag, release, '-m', 'Release ' + gitTag])
    run('git', [
      'push',
      '--atomic',
      remote,
      release + ':refs/heads/' + releaseBranch,
      'refs/tags/' + gitTag,
    ])
  } else {
    run('git', ['push', remote, commit + ':refs/heads/' + releaseBranch])
  }
}
if (publish) {
  verifyTarball()
  run(npm, publishArgs)
  console.log('Published ' + pkg.name + '@' + version + ' with tag ' + tag)
} else {
  console.log('Prepared ' + tarball + '. Nothing was published to npm.')
}
