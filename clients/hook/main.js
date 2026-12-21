import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'

const client = new QueryClient()
function App() {
  const catalog = useQuery({
    queryKey: ['catalog'],
    queryFn: () =>
      fetch('/api/catalog.json', { critical: true, credentials: 'omit', redirect: 'error' }).then(
        (r) => r.json(),
      ),
  })
  return catalog.data?.title ?? 'Loading catalog…'
}
createRoot(document.querySelector('main')).render(
  createElement(QueryClientProvider, { client }, createElement(App)),
)
