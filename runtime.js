// Serialized into the page. Never capture module state or patch fetch.
export function launch(key, route, path, load, client) {
  try {
    const mark = (event) => {
      try {
        if (globalThis.__BETTER_CSR_DIAGNOSTICS__ === true)
          performance.mark('better-csr.' + key.slice(-16) + '.' + event)
      } catch {}
    }
    if (route.endsWith('/:id')) {
      const prefix = route.slice(0, -3)
      const id = location.pathname.slice(prefix.length)
      if (!location.pathname.startsWith(prefix) || !/^\d{1,16}$/.test(id)) return
      route = prefix + id
      path = path.replace(':id', id)
    }
    const language = navigator.language
    const current = () =>
      !globalThis.__BETTER_CSR_DISABLED__ &&
      navigator.language === language &&
      location.pathname === route &&
      !location.search &&
      !location.hash &&
      new URL(path, document.baseURI).origin === location.origin &&
      !navigator.serviceWorker?.controller
    // Connectivity and visibility govern new work only. A settled response or
    // rejection remains the consumer's even if the device just went offline.
    const canStart = () =>
      !document.hidden &&
      !document.prerendering &&
      navigator.onLine !== false &&
      !navigator.connection?.saveData
    if (
      document.readyState !== 'loading' ||
      key in globalThis ||
      !current() ||
      !canStart() ||
      typeof fetch !== 'function' ||
      typeof AbortController !== 'function'
    )
      return

    const controller = new AbortController()
    const start = performance.now()
    const navigation = globalThis.navigation
    const events = ['pagehide', 'popstate', 'hashchange', 'better-csr:disable', 'languagechange']
    let request,
      timer,
      active = true
    function release() {
      active = false
      if (globalThis[key] === claim) delete globalThis[key]
      clearTimeout(timer)
      for (const name of events) removeEventListener(name, revoke)
      document.removeEventListener?.('freeze', revoke)
      navigation?.removeEventListener?.('currententrychange', checkRoute)
      navigation?.removeEventListener?.('navigate', checkRoute)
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
    function checkRoute() {
      if (!valid()) revoke()
    }
    function dispatch(decode) {
      if (!active || !valid() || !canStart()) return revoke()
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
    function claim() {
      if (!active || !valid() || !request) return revoke()
      release()
      mark('adopted')
      return request
    }
    globalThis[key] = claim
    try {
      for (const name of events) addEventListener(name, revoke)
      document.addEventListener?.('freeze', revoke)
      navigation?.addEventListener?.('currententrychange', checkRoute)
      navigation?.addEventListener?.('navigate', checkRoute)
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
