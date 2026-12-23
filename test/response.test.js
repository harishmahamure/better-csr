import { getEventListeners } from 'node:events'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { launch } from '../runtime.js'

function page() {
  const events = new EventTarget()
  const calls = []
  const context = vm.createContext({
    URL,
    performance,
    AbortController,
    setTimeout,
    clearTimeout,
    document: { readyState: 'loading', baseURI: 'https://site.test/' },
    location: new URL('https://site.test/'),
    navigator: {},
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    fetch(url, { signal }) {
      const task = Promise.withResolvers()
      calls.push({ ...task, url, signal })
      signal.addEventListener('abort', () => task.reject(signal.reason))
      return task.promise
    },
  })
  function start(key) {
    vm.runInContext(
      '(' + launch.toString() + ')(' + JSON.stringify(key) + ',"/","/api/items.json")',
      context,
    )
    return calls.at(-1)
  }
  return { start, calls, events, context }
}

test('all HTTP error statuses and empty response statuses retain native resolution', async () => {
  const { context, start } = page()
  for (const status of [204, 205, 304, 400, 401, 403, 404, 408, 409, 429, 500, 502, 503, 504]) {
    const task = start('item')
    const response = new Response(null, { status, headers: { 'Retry-After': '42' } })
    task.resolve(response)
    const promise = context.item()
    assert.equal(promise, task.promise)
    assert.equal(await promise, response)
    assert.equal(response.headers.get('retry-after'), '42')
    assert.equal(await response.text(), '')
  }
})
test('application owns each body reader and parser errors', async () => {
  const { context, start } = page()
  for (const [reader, body] of [
    ['json', '{"item":1}'],
    ['text', 'a'],
    ['blob', 'b'],
    ['arrayBuffer', 'c'],
    ['formData', new URLSearchParams({ item: 'd' })],
  ]) {
    const task = start('item')
    const response = new Response(body)
    response.clone = () => {
      throw Error('No cloning')
    }
    task.resolve(response)
    const adopted = await context.item()
    assert.equal(adopted.bodyUsed, false)
    const result = await adopted[reader]()
    if (reader === 'json') assert.deepEqual(result, { item: 1 })
    if (reader === 'text') assert.equal(result, 'a')
    if (reader === 'blob') assert.equal(await result.text(), 'b')
    if (reader === 'arrayBuffer') assert.equal(new TextDecoder().decode(result), 'c')
    if (reader === 'formData') assert.equal(result.get('item'), 'd')
    await assert.rejects(adopted.text(), TypeError)
  }
  const bad = start('bad')
  bad.resolve(new Response('not JSON'))
  await assert.rejects((await context.bad()).json(), SyntaxError)
})
test('locked or consumed streams do not trigger a replacement fetch', async () => {
  const { context, start, calls } = page()
  for (const locked of [true, false]) {
    const task = start('item')
    const response = new Response('body')
    const reader = locked ? response.body.getReader() : undefined
    if (!locked) await response.text()
    task.resolve(response)
    await assert.rejects((await context.item()).text(), TypeError)
    reader?.releaseLock()
  }
  assert.equal(calls.length, 2)
})
test('navigation and disposal only cancel outstanding unclaimed work', async () => {
  for (const event of ['pagehide', 'popstate', 'hashchange', 'better-csr:disable']) {
    const { context, start, events } = page()
    const a = start('a'),
      b = start('b')
    const adopted = context.a()
    events.dispatchEvent(new Event(event))
    assert.equal(a.signal.aborted, false)
    assert.equal(b.signal.aborted, true)
    assert.equal(context.b, undefined)
    a.resolve(new Response('done'))
    assert.equal(await (await adopted).text(), 'done')
  }
})
test('early transport errors keep their identity and do not retry', async () => {
  const { context, start, calls } = page()
  for (const error of [
    new TypeError('offline'),
    new DOMException('cancel', 'AbortError'),
    new DOMException('deadline', 'TimeoutError'),
  ]) {
    const task = start('item')
    task.reject(error)
    await new Promise((resolve) => setImmediate(resolve))
    await assert.rejects(context.item(), (value) => value === error)
  }
  assert.equal(calls.length, 3)
})

test('cleanup preserves a replacement created by another owner', () => {
  const { context, start, events } = page()
  const task = start('item')
  context.item = 'new owner'
  events.dispatchEvent(new Event('pagehide'))
  assert.equal(task.signal.aborted, true)
  assert.equal(context.item, 'new owner')
})

test('losing connectivity after dispatch never discards an early response or error', async () => {
  for (const outcome of ['success', 'failure']) {
    const { start, calls, context } = page()
    const task = start('catalog')
    const error = new TypeError('network lost')
    if (outcome === 'success') task.resolve(new Response('already downloaded'))
    else task.reject(error)
    context.navigator.onLine = false
    await new Promise((resolve) => setImmediate(resolve))
    const adopted = context.catalog()
    assert.equal(adopted, task.promise)
    if (outcome === 'success') assert.equal(await (await adopted).text(), 'already downloaded')
    else await assert.rejects(adopted, (value) => value === error)
    assert.equal(calls.length, 1)
    assert.equal(task.signal.aborted, false)
  }
})
test('a frozen document releases only unclaimed work, and resume does not restart it', async () => {
  const { context, start, calls } = page()
  const doc = Object.assign(new EventTarget(), context.document)
  context.document = doc
  const a = start('a'),
    b = start('b')
  const first = context.a()
  doc.dispatchEvent(new Event('freeze'))
  doc.dispatchEvent(new Event('resume'))
  assert.equal(b.signal.aborted, true)
  assert.equal(context.b, undefined)
  assert.equal(a.signal.aborted, false)
  assert.equal(calls.length, 2)
  a.resolve('owned')
  assert.equal(await first, 'owned')
})
test('same-document navigation away and back cannot revive a stale claim', () => {
  const { context, start } = page()
  const navigation = new EventTarget()
  context.navigation = navigation
  const task = start('item')
  const claim = context.item
  navigation.dispatchEvent(new Event('currententrychange'))
  assert.equal(task.signal.aborted, false)
  context.location.pathname = '/away'
  navigation.dispatchEvent(new Event('currententrychange'))
  context.location.pathname = '/'
  navigation.dispatchEvent(new Event('currententrychange'))
  assert.equal(task.signal.aborted, true)
  assert.equal(claim(), undefined)
})

test('delayed decoder rechecks dispatch policy before spending network bytes', async () => {
  for (const change of ['offline', 'hidden', 'prerendering', 'saveData']) {
    const { context, calls } = page()
    const decoder = Promise.withResolvers()
    context.load = () => decoder.promise
    vm.runInContext('(' + launch.toString() + ')("item","/","/api/items.json",load)', context)
    assert.equal(typeof context.item, 'function')
    if (change === 'offline') context.navigator.onLine = false
    else if (change === 'saveData') context.navigator.connection = { saveData: true }
    else context.document[change] = true
    decoder.resolve({ default: (response) => response })
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(calls.length, 0, change)
    assert.equal(context.item, undefined, change)
  }
})

test('permission and consent revocation, locale changes invalidate pending claims', () => {
  for (const event of ['better-csr:disable', 'languagechange', 'silent']) {
    const { context, start, events } = page()
    const task = start('item')
    const claim = context.item
    if (event === 'silent') context.navigator.language = 'fr'
    else events.dispatchEvent(new Event(event))
    assert.equal(claim(), undefined)
    assert.ok(task.signal.aborted)
    assert.equal(context.item, undefined)
  }
})
test('delayed headers and large JSON retain a single body owner', async () => {
  const { context, start, calls } = page()
  const task = start('item')
  const adopted = context.item()
  await new Promise((resolve) => setTimeout(resolve, 25))
  const data = { text: 'a'.repeat(4 * 1024 * 1024) }
  const response = Response.json(data)
  task.resolve(response)
  assert.equal(await adopted, response)
  assert.deepEqual(await response.json(), data)
  await assert.rejects(response.json(), TypeError)
  assert.equal(calls.length, 1)
})
test('slow binary body interruption and cancellation reach the native stream', async () => {
  for (const cancel of [true, false]) {
    const { context, start, calls } = page()
    const task = start('item')
    let controller, cancelled
    task.resolve(
      new Response(
        new ReadableStream({
          start(value) {
            controller = value
          },
          cancel(reason) {
            cancelled = reason
          },
        }),
      ),
    )
    const reader = (await context.item()).body.getReader()
    controller.enqueue(new Uint8Array([255, 0]))
    assert.deepEqual((await reader.read()).value, new Uint8Array([255, 0]))
    const pending = reader.read()
    await new Promise((resolve) => setImmediate(resolve))
    if (cancel) {
      await reader.cancel('done')
      assert.equal(cancelled, 'done')
      assert.ok((await pending).done)
    } else {
      controller.error(new TypeError('interrupted'))
      await assert.rejects(pending, /interrupted/)
    }
    assert.equal(calls.length, 1)
  }
})
test('independent documents and 3000 navigation cycles release listeners', () => {
  const a = page(),
    b = page()
  const other = b.start('item')
  for (let i = 0; i < 3000; i++) {
    const task = a.start('item')
    a.events.dispatchEvent(new Event('pagehide'))
    assert.equal(a.context.item, undefined)
    assert.ok(task.signal.aborted)
  }
  assert.equal(b.context.item(), other.promise)
  assert.equal(other.signal.aborted, false)
  other.resolve(new Response())
})

test('bootstrap failure and application crashes leave no listener after expiry', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const broken of [true, false]) {
    const { context, events, start } = page()
    if (broken)
      context.fetch = () => {
        throw new TypeError('unavailable')
      }
    const task = start('item')
    t.mock.timers.tick(10000)
    assert.equal(context.item, undefined)
    if (!broken) assert.ok(task.signal.aborted)
    for (const name of [
      'pagehide',
      'popstate',
      'hashchange',
      'languagechange',
      'better-csr:disable',
    ])
      assert.equal(getEventListeners(events, name).length, 0)
  }
})
