export function getCatalog() {
  return fetch('/api/catalog.json', {
    critical: true,
    credentials: 'omit',
    redirect: 'error',
  }).then((r) => r.json())
}
