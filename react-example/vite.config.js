import betterCSR from '@harishmahamure/better-csr/vite'
import { serveUsers } from './users.js'

const liveDirectory = {
  name: 'demo-directory',
  configurePreviewServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.method !== 'GET' || req.url !== '/api/users.json') return next()
      return serveUsers(res)
    })
  },
}

export default ({ mode }) => ({
  plugins: [
    mode === 'live' && liveDirectory,
    mode !== 'baseline' &&
      betterCSR({
        mode: 'explicit',
        strict: true,
        adapters: { react: true },
        approve: {
          entry: 'main.js',
          route: '/',
          binding: 'catalog',
          publicRead: true,
        },
        rendering: { mode: 'loader', inlineStyles: true },
      }),
  ],
})
