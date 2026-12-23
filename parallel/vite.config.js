import betterCSR from '../vite.js'
export default ({ mode }) => ({
  build: { sourcemap: true },
  plugins: [
    betterCSR({
      mode: 'explicit',
      enabled: mode !== 'baseline',
      strict: true,
      approve: { entry: 'src/start.ts', route: '/', publicRead: true },
      requests: { maxConcurrent: 2 },
    }),
  ],
})
