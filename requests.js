// Application-side only. One graph belongs to one route and privacy context.
function validSignal(signal) {
  return (
    signal === undefined ||
    (typeof signal?.aborted === 'boolean' &&
      typeof signal.addEventListener === 'function' &&
      typeof signal.removeEventListener === 'function')
  )
}

function validate(definitions) {
  const nodes = new Map()
  for (const [name, spec] of Object.entries(definitions)) {
    const deps = spec?.dependsOn ?? []
    if (
      !name ||
      typeof spec?.run !== 'function' ||
      !Array.isArray(deps) ||
      deps.length > 32 ||
      new Set(deps).size !== deps.length
    )
      throw new TypeError('Invalid request definition or duplicate dependency: ' + name)
    nodes.set(name, { run: spec.run, deps: [...deps] })
  }
  if (!nodes.size || nodes.size > 32) throw new RangeError('Expected 1–32 requests')
  const depths = new Map()
  function depth(name) {
    if (!nodes.has(name)) throw new TypeError('Unknown dependency: ' + name)
    if (depths.get(name) === 0) throw new TypeError('Dependency cycle at ' + name)
    if (depths.has(name)) return depths.get(name)
    depths.set(name, 0)
    const result = 1 + Math.max(0, ...nodes.get(name).deps.map(depth))
    if (result > 8) throw new RangeError('Maximum request depth is 8')
    depths.set(name, result)
    return result
  }
  for (const name of nodes.keys()) depth(name)
  return nodes
}

export function createRequestGraph(
  definitions,
  { maxConcurrent = 4, timeoutMs = 10000, signal } = {},
) {
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 8)
    throw new RangeError('maxConcurrent must be an integer from 1 to 8')
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000)
    throw new RangeError('timeoutMs must be an integer from 1 to 60000')
  if (!validSignal(signal)) throw new TypeError('Expected an AbortSignal')
  const nodes = validate(definitions)
  const pending = new Map()
  const queue = new Set()
  let running = 0,
    disposed = false,
    reason

  function finish(job, ok, value) {
    if (pending.get(job.name) !== job) return
    pending.delete(job.name)
    queue.delete(job)
    clearTimeout(job.timer)
    if (!ok) job.controller.abort(value)
    for (const consumer of job.consumers) {
      consumer.cleanup()
      if (ok) consumer.resolve(value)
      else consumer.reject(value)
    }
    job.consumers.clear()
  }

  async function execute(job) {
    running++
    try {
      const value = await job.node.run({ signal: job.controller.signal, dependencies: job.inputs })
      if (
        (typeof Response !== 'undefined' && value instanceof Response) ||
        (typeof ReadableStream !== 'undefined' && value instanceof ReadableStream)
      )
        throw new TypeError('Parse the response before sharing it')
      finish(job, true, value)
    } catch (error) {
      finish(job, false, error)
    } finally {
      // A task ignoring cancellation still occupies its actual slot.
      running--
      drain()
    }
  }

  function drain() {
    while (!disposed && running < maxConcurrent && queue.size) {
      const job = queue.values().next().value
      queue.delete(job)
      void execute(job)
    }
  }

  function start(name) {
    const node = nodes.get(name)
    const controller = new AbortController()
    const job = { name, node, controller, consumers: new Set() }
    pending.set(name, job)
    job.timer = setTimeout(
      () => finish(job, false, new DOMException('Request timed out', 'TimeoutError')),
      timeoutMs,
    )
    // Acquire dependencies before taking a slot, including at concurrency one.
    Promise.all(node.deps.map((dep) => read(dep, controller.signal))).then(
      (values) => {
        if (controller.signal.aborted) return
        job.inputs = Object.freeze(Object.fromEntries(node.deps.map((dep, i) => [dep, values[i]])))
        queue.add(job)
        drain()
      },
      (error) => finish(job, false, error),
    )
    return job
  }

  function read(name, consumerSignal) {
    if (disposed) return Promise.reject(reason)
    if (!nodes.has(name)) return Promise.reject(new TypeError('Unknown request: ' + name))
    if (!validSignal(consumerSignal))
      return Promise.reject(new TypeError('Expected an AbortSignal'))
    if (consumerSignal?.aborted) return Promise.reject(consumerSignal.reason)
    const job = pending.get(name) ?? start(name)
    return new Promise((resolve, reject) => {
      function cleanup() {
        consumerSignal?.removeEventListener('abort', cancel)
      }
      const consumer = { resolve, reject, cleanup }
      function cancel() {
        cleanup()
        job.consumers.delete(consumer)
        reject(consumerSignal.reason)
        if (!job.consumers.size) finish(job, false, consumerSignal.reason)
      }
      consumerSignal?.addEventListener('abort', cancel, { once: true })
      job.consumers.add(consumer)
    })
  }
  function dispose(error = new DOMException('Request graph disposed', 'AbortError')) {
    if (disposed) return
    disposed = true
    reason = error
    signal?.removeEventListener('abort', onAbort)
    for (const job of pending.values()) finish(job, false, error)
  }
  function onAbort() {
    dispose(signal.reason)
  }
  if (signal?.aborted) onAbort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  return { read, dispose }
}
