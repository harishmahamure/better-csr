export function getCatalog() {
  return fetch('/api/catalog.json', { credentials: 'omit', redirect: 'error' }).then((r) =>
    r.json(),
  )
}
