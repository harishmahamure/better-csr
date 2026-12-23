import betterCSR from '../vite.js'
export default ({ mode }) => ({
  plugins: [
    betterCSR({
      mode: 'explicit',
      enabled: mode !== 'baseline',
      strict: true,
      approve: {
        entry: 'main.js',
        route: '/products/:id',
        endpoints: ['/api/products/:id.json'],
        publicRead: true,
      },
    }),
  ],
})
