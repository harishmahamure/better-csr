import { resolve } from 'node:path'
import betterCSR from '../vite.js'

export const pages = [
  {
    html: 'index.html',
    entry: 'home.js',
    route: '/',
    publicRead: true,
    endpoints: ['/api/products.json'],
  },
  {
    html: 'stores/index.html',
    entry: 'stores/main.js',
    route: '/stores/',
    publicRead: true,
    endpoints: ['/api/stores.json'],
  },
]
export default ({ mode }) => ({
  build: {
    rolldownOptions: {
      input: ['index.html', 'stores/index.html', 'other.html'].map((file) =>
        resolve(import.meta.dirname, file),
      ),
    },
  },
  plugins: [betterCSR({ mode: 'explicit', enabled: mode !== 'baseline', pages, strict: true })],
})
