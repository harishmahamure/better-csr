import { getCatalog as read } from './catalog.js'
const catalog = read()
catalog
  .then((data) => {
    document.querySelector('main').textContent = data.title
  })
  .catch(() => {
    document.querySelector('main').textContent = 'Catalog unavailable'
  })
document.querySelector('button').onclick = () => location.reload()
