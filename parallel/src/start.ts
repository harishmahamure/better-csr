const products = fetch('/api/products.json', {
  critical: true,
  credentials: 'omit',
  redirect: 'error',
})
const stores = fetch('/api/stores.json', { critical: true, credentials: 'omit', redirect: 'error' })

async function label(request: Promise<Response>) {
  try {
    const response = await request
    return response.ok ? (await response.json()).name : 'HTTP ' + response.status
  } catch {
    return 'Unavailable'
  }
}
Promise.all([label(products), label(stores)]).then((names) => {
  document.querySelector('main')!.textContent = names.join(' / ')
})
