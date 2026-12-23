import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequestGraph } from '@harishmahamure/better-csr/requests'

const tick = () => new Promise((resolve) => setImmediate(resolve))

test('shared graph reads detach independently, keep parsed data and expire on settlement', async () => {
  const gate = Promise.withResolvers()
  let calls = 0,
    transport
  const graph = createRequestGraph({
    product: {
      run({ signal }) {
        calls++
        transport = signal
        return gate.promise
      },
    },
  })
  const a = new AbortController()
  const first = graph.read('product', a.signal)
  const second = graph.read('product')
  await tick()
  a.abort(new Error('unmounted'))
  await assert.rejects(first, /unmounted/)
  assert.equal(transport.aborted, false)
  gate.resolve({ id: 1 })
  assert.deepEqual(await second, { id: 1 })
  assert.equal(calls, 1)
  await graph.read('product')
  assert.equal(calls, 2)
})
test('last cancellation propagates through dependencies and aborted readers never dispatch', async () => {
  const consumer = new AbortController()
  let calls = 0,
    transport
  const graph = createRequestGraph({
    a: {
      run({ signal }) {
        calls++
        transport = signal
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason)),
        )
      },
    },
    b: {
      dependsOn: ['a'],
      run() {
        assert.fail('canceled task ran')
      },
    },
  })
  await assert.rejects(graph.read('b', AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(calls, 0)
  const pending = graph.read('b', consumer.signal)
  await tick()
  consumer.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.ok(transport.aborted)
  assert.equal(calls, 1)
})
test('diamond graph shares one upstream and does not deadlock at concurrency one', async () => {
  const order = []
  const graph = createRequestGraph(
    {
      product: {
        run() {
          order.push('product')
          return 9
        },
      },
      related: {
        dependsOn: ['product'],
        run({ dependencies }) {
          order.push('related')
          return dependencies.product + 1
        },
      },
      details: {
        dependsOn: ['product'],
        run({ dependencies }) {
          order.push('details')
          return dependencies.product
        },
      },
      page: {
        dependsOn: ['related', 'details'],
        run({ dependencies }) {
          order.push('page')
          return dependencies
        },
      },
    },
    { maxConcurrent: 1 },
  )
  assert.deepEqual(await graph.read('page'), { details: 9, related: 10 })
  assert.deepEqual(order, ['product', 'related', 'details', 'page'])
})
test('failures skip dependents, release sibling subscriptions and leave other consumers running', async () => {
  const gate = Promise.withResolvers()
  let calls = 0,
    ran = false
  const graph = createRequestGraph({
    fail: {
      run() {
        throw Error('offline')
      },
    },
    sibling: {
      run() {
        calls++
        return gate.promise
      },
    },
    child: {
      dependsOn: ['fail', 'sibling'],
      run() {
        ran = true
      },
    },
  })
  const pending = graph.read('child')
  const other = graph.read('sibling')
  await assert.rejects(pending, /offline/)
  gate.resolve(42)
  assert.equal(await other, 42)
  assert.equal(ran, false)
  assert.equal(calls, 1)
})
test('timeouts include queueing, dispose is idempotent and a late result cannot revive a job', async () => {
  const gate = Promise.withResolvers()
  let active,
    count = 0
  const graph = createRequestGraph(
    {
      slow: {
        run({ signal }) {
          active = signal
          return gate.promise
        },
      },
      queued: {
        run() {
          count++
        },
      },
    },
    { maxConcurrent: 1, timeoutMs: 20 },
  )
  const results = await Promise.allSettled([graph.read('slow'), graph.read('queued')])
  assert.deepEqual(
    results.map((row) => row.reason.name),
    ['TimeoutError', 'TimeoutError'],
  )
  assert.ok(active.aborted)
  gate.resolve(1)
  await tick()
  assert.equal(count, 0)
  graph.dispose()
  graph.dispose()
  await assert.rejects(graph.read('slow'), { name: 'AbortError' })
})
test('navigation abort rejects all readers and never starts pending work', async () => {
  const nav = new AbortController()
  let calls = 0
  const graph = createRequestGraph(
    {
      x: {
        run() {
          calls++
        },
      },
    },
    { signal: nav.signal },
  )
  const pending = graph.read('x')
  nav.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(graph.read('x'), { name: 'AbortError' })
  assert.equal(calls, 0)
})
test('graph validation rejects cycles, duplicate or missing inputs and unbounded shapes', () => {
  const run = () => assert.fail('validation executed a task')
  for (const deps of [['a'], ['b', 'b'], ['unknown']])
    assert.throws(() => createRequestGraph({ a: { dependsOn: deps, run }, b: { run } }))
  const chain = (n) =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [
        String(i),
        { run, dependsOn: i ? [String(i - 1)] : [] },
      ]),
    )
  assert.throws(() => createRequestGraph(chain(9)), /depth/)
  assert.throws(() => createRequestGraph(chain(33)), /32/)
  assert.throws(() => createRequestGraph(chain(2), { maxConcurrent: 9 }))
  assert.throws(() => createRequestGraph(chain(2), { timeoutMs: 0 }))
})
test('one-use bodies cannot be shared', async () => {
  for (const result of [new Response('x'), new ReadableStream()]) {
    const graph = createRequestGraph({ x: { run: () => result } })
    await assert.rejects(graph.read('x'), /Parse/)
  }
})

test('invalid signals cannot orphan work and unknown names cannot schedule tasks', async () => {
  let calls = 0
  const defs = { read: { run: () => ++calls } }
  assert.throws(() => createRequestGraph(defs, { signal: {} }), /AbortSignal/)
  const graph = createRequestGraph(defs)
  await assert.rejects(graph.read('read', {}), /AbortSignal/)
  await assert.rejects(graph.read('missing'), /Unknown/)
  await tick()
  assert.equal(calls, 0)
})
test('a late completion from an abandoned task cannot settle a fresh read', async () => {
  const gates = [Promise.withResolvers(), Promise.withResolvers()]
  let i = 0
  const graph = createRequestGraph({ x: { run: () => gates[i++].promise } })
  const controller = new AbortController()
  const first = graph.read('x', controller.signal)
  await tick()
  controller.abort()
  await assert.rejects(first, { name: 'AbortError' })
  const next = graph.read('x')
  await tick()
  gates[0].resolve('old')
  await tick()
  gates[1].resolve('new')
  assert.equal(await next, 'new')
})

test('bounded fan-out queues work in declaration order and skips canceled waiters', async () => {
  const gates = Array.from({ length: 6 }, () => Promise.withResolvers())
  const order = []
  let running = 0,
    peak = 0
  const tasks = Object.fromEntries(
    gates.map((gate, i) => [
      'item' + i,
      {
        async run() {
          running++
          peak = Math.max(peak, running)
          order.push(i)
          await gate.promise
          running--
          return i
        },
      },
    ]),
  )
  const graph = createRequestGraph(tasks, { maxConcurrent: 2 })
  const skip = new AbortController()
  const results = Promise.allSettled(
    Object.keys(tasks).map((name, i) => graph.read(name, i === 3 ? skip.signal : undefined)),
  )
  await tick()
  assert.deepEqual(order, [0, 1])
  skip.abort()
  for (const gate of gates) {
    gate.resolve()
    await tick()
  }
  assert.equal(peak, 2)
  assert.deepEqual(order, [0, 1, 2, 4, 5])
  assert.equal((await results)[3].reason.name, 'AbortError')
})

test('rotating the application privacy context isolates late results from new readers', async () => {
  const oldResult = Promise.withResolvers()
  const old = createRequestGraph({ catalog: { run: () => oldResult.promise } })
  const previous = old.read('catalog')
  await tick()
  old.dispose()
  await assert.rejects(previous, { name: 'AbortError' })
  const next = createRequestGraph({ catalog: { run: () => 'new tenant' } })
  const current = next.read('catalog')
  oldResult.resolve('old tenant')
  assert.equal(await current, 'new tenant')
  await assert.rejects(old.read('catalog'), { name: 'AbortError' })
  next.dispose()
})
