import betterCSR from '@harishmahamure/better-csr/vite'

export default {
  plugins: [
    betterCSR({
      mode: process.env.AQ_MODE ?? 'analyze',
      approve: { entry: 'main.js', route: '/', binding: 'catalog', publicRead: true },
    }),
  ],
}
