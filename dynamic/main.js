const id = location.pathname.split('/')[2]
const product = fetch(`/api/products/${id}.json`, {
  critical: true,
  credentials: 'omit',
  redirect: 'error',
})

Promise.all([product, import('./details.js')])
  .then(([response, details]) => {
    if (!response.ok) throw Error('Product unavailable')
    return details.show(response)
  })
  .catch(() => {
    document.querySelector('h1').textContent = 'Choose a product'
  })
