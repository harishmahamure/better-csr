import betterCSR from '../../vite.js'
export default {
  plugins: [
    betterCSR({
      mode: process.env.AQ_MODE ?? 'explicit',
      adapters: { react: true },
      moduleBudget: 32768,
      approve: { entry: 'main.js', route: '/', publicRead: true },
    }),
  ],
}
