import { QueryClient } from '@tanstack/react-query'
const client = new QueryClient()
const catalog = client.fetchQuery({
  queryKey: ['catalog'],
  queryFn: () =>
    fetch('/api/catalog.json', { critical: true, credentials: 'omit', redirect: 'error' }).then(
      (r) => r.json(),
    ),
})
catalog
  .then((data) => {
    document.querySelector('main').textContent = data.title
  })
  .catch(() => {
    document.querySelector('main').textContent = 'Failed'
  })
