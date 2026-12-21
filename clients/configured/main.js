import client from './client.js'
const catalog = client.get('/api/catalog.json', { critical: true })
catalog
  .then((response) => {
    document.querySelector('main').textContent = response.data.title
  })
  .catch((error) => {
    document.querySelector('main').textContent = error.code
  })
