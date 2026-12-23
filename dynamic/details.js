import { createRequestGraph } from '@harishmahamure/better-csr/requests'

export async function show(response) {
  const graph = createRequestGraph({
    product: { run: () => response.json() },
    category: {
      dependsOn: ['product'],
      async run({ signal, dependencies }) {
        const { title, categoryId } = dependencies.product
        document.querySelector('h1').textContent = title
        if (!Number.isSafeInteger(categoryId) || categoryId < 1) throw Error('Invalid category')
        const result = await fetch('/api/categories/' + categoryId + '.json', {
          credentials: 'omit',
          redirect: 'error',
          signal,
        })
        if (!result.ok) throw Error('Category unavailable')
        return result.json()
      },
    },
  })
  const details = new AbortController()
  const button = document.querySelector('button')
  button.disabled = false
  button.onclick = () => details.abort()
  const leave = () => graph.dispose()
  addEventListener('pagehide', leave, { once: true })
  const render = (selector, text) => {
    document.querySelector(selector).textContent = text
  }
  try {
    await Promise.all([
      graph.read('category').then(
        (category) => render('#category', category.name),
        () => render('#category', 'Category unavailable'),
      ),
      graph.read('category', details.signal).then(
        (category) => render('#details', category.description),
        () =>
          render('#details', details.signal.aborted ? 'Details cancelled' : 'Details unavailable'),
      ),
    ])
  } finally {
    removeEventListener('pagehide', leave)
    button.disabled = true
    button.onclick = null
    graph.dispose()
  }
}
