import axios from 'axios'
const catalog = axios.get('/api/catalog.json', {
  critical: true,
  adapter: 'fetch',
  withCredentials: false,
  withXSRFToken: false,
  fetchOptions: { redirect: 'error' },
})
catalog
  .then((response) => {
    document.querySelector('main').textContent = response.data.title
  })
  .catch((error) => {
    document.querySelector('main').textContent = error.code
  })
