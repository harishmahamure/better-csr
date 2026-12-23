import { QueryClient } from '@tanstack/react-query'
const client = new QueryClient()
const catalog = client.prefetchQuery({
  queryKey: ['catalog', 1],
  staleTime: 30000,
  gcTime: 60000,
  retry: false,
  queryFn: () =>
    fetch('/api/catalog.json', { critical: true, credentials: 'omit', redirect: 'error' }).then(
      (r) => r.json(),
    ),
})
catalog.then(() => {
  document.querySelector('main').textContent =
    client.getQueryData(['catalog', 1])?.title ?? 'Failed'
})
