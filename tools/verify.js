import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { version } from 'vite'
assert.equal(process.versions.node.split('.')[0], '26')
assert.equal(version, '8.4.0')
const run = (task, env = {}) =>
  execFileSync(process.execPath, [process.env.npm_execpath, 'run', task], {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  })
for (const task of [
  'check',
  'test',
  'build',
  'build:react',
  'test:render',
  'test:clients',
  'audit',
  'test:package',
])
  run(task)
const read = (file) => JSON.parse(readFileSync('artifacts/' + file + '.json'))
const first = read('package-report')
run('test:package')
assert.deepEqual(read('package-report'), first)
run('benchmark:build')
run('benchmark:scale')
const failures = []
for (const [root, { byMode }] of Object.entries(read('build-benchmark').fixtures)) {
  const baseline = byMode.off.p50
  if (byMode.explicit.p50 - baseline > Math.max(100, baseline * 0.1))
    failures.push(root + ' build time')
}
for (const ENGINE of ['chromium', 'firefox', 'webkit']) {
  try {
    run('test:browser', { ENGINE })
    run('benchmark', { ENGINE, TRIALS: '30', REPRESENTATIVE: '0' })
    let improved = false
    for (const { root, delay, skip, metrics, count, samples } of read('benchmark-' + ENGINE).runs) {
      const name = [ENGINE, root, delay, skip].join(' ')
      assert.ok(count >= 30)
      if (samples.some((s) => s.mode === 'explicit' && s.calls !== 1))
        failures.push(name + ' requests')
      if (
        !skip &&
        metrics.readyMs.explicit.p75 < metrics.readyMs.off.p75 &&
        metrics.dispatchMs.explicit?.p75 < metrics.dispatchMs.off?.p75
      )
        improved = true
      const { lcpMs, cls, longTasks } = metrics
      if (
        ENGINE === 'chromium' &&
        (!lcpMs.explicit || !lcpMs.off || !cls.explicit || !cls.off || !longTasks.explicit)
      )
        failures.push(name + ' incomplete metrics')
      if (
        lcpMs.explicit &&
        lcpMs.off &&
        lcpMs.explicit.p75 - lcpMs.off.p75 > Math.max(50, lcpMs.off.p75 * 0.05)
      )
        failures.push(name + ' LCP')
      if (cls.explicit && cls.off && cls.explicit.p75 - cls.off.p75 > 0.01)
        failures.push(name + ' CLS')
      if (samples.some((s) => s.mode === 'explicit' && s.longTasks > 0))
        failures.push(name + ' long tasks require attribution')
    }
    if (!improved) failures.push(ENGINE + ' no earlier discovery and readiness')
  } catch (error) {
    console.error(error)
    failures.push(ENGINE)
  }
}
assert.deepEqual(failures, [])
