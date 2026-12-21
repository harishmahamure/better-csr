const catalog = fetch('/api/catalog.json', { credentials: 'omit', redirect: 'error' })

async function render(request) {
  const main = document.querySelector('main')
  try {
    const response = await request
    if (!response.ok) throw new Error('HTTP ' + response.status)
    main.textContent = (await response.json()).title
  } catch {
    main.textContent = 'Catalog unavailable'
  }
}

render(catalog)
document.querySelector('button').onclick = () => render(fetch('/api/catalog.json'))
