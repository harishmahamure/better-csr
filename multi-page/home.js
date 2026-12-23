const data = fetch('/api/products.json', { critical: true, credentials: 'omit', redirect: 'error' })
data
  .then((response) => {
    if (!response.ok) throw new Error('Unavailable')
    return response.json()
  })
  .then((row) => {
    document.querySelector('main').textContent = row.name
  })
  .catch(() => {
    document.querySelector('main').textContent = 'Unavailable'
  })
