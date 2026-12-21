// Serialized into the page. Never capture module state or patch fetch.
export function launch(key, route, path, load, client) {
  try {
    const mark = (event) => {
      try {
        if (globalThis.__BETTER_CSR_DIAGNOSTICS__ === true)
          performance.mark('better-csr.' + key.slice(-16) + '.' + event)
      } catch {}
    }
    const current = () =>
      !globalThis.__BETTER_CSR_DISABLED__ &&
      location.pathname === route &&
      !location.search &&
      !location.hash &&
      new URL(path, document.baseURI).origin === location.origin &&
      !navigator.serviceWorker?.controller &&
      navigator.onLine !== false
    if (
      document.readyState !== 'loading' ||
      key in globalThis ||
      !current() ||
      document.prerendering ||
      document.hidden ||
      navigator.connection?.saveData ||
      typeof fetch !== 'function' ||
      typeof AbortController !== 'function'
    )
      return

    const controller = new AbortController()
    const start = performance.now()
    const events = ['pagehide', 'popstate', 'hashchange', 'better-csr:disable']
    let request,
      timer,
      active = true
    function release() {
      active = false
      delete globalThis[key]
      clearTimeout(timer)
      for (const name of events) removeEventListener(name, revoke)
    }
    function revoke() {
      if (!active) return
      release()
      mark(request ? 'revoked' : 'fallback')
      controller.abort()
    }
    function valid() {
      try {
        return current() && performance.now() - start < 10000
      } catch {
        return false
      }
    }
    function dispatch(decode) {
      if (!active || !valid() || document.hidden) return revoke()
      if (client) request = decode(path, controller.signal)
      else {
        const response = fetch(path, {
          credentials: 'omit',
          redirect: 'error',
          signal: controller.signal,
        })
        request = decode ? response.then(decode) : response
      }
      request.then(
        () => mark('fulfilled'),
        () => mark('rejected'),
      )
      mark('dispatch')
    }
    globalThis[key] = () => {
      if (!active || !valid() || !request) return revoke()
      release()
      mark('adopted')
      return request
    }
    try {
      for (const name of events) addEventListener(name, revoke)
      timer = setTimeout(revoke, 10000)
      if (load) {
        load()
          .then((module) => {
            if (typeof module.default !== 'function') return revoke()
            dispatch(module.default)
          })
          .catch(revoke)
      } else dispatch()
    } catch {
      revoke()
    }
  } catch {
    // Optional bootstrap. The application retains its original fetch.
  }
}
