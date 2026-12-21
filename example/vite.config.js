import betterCSR from '@harishmahamure/better-csr/vite'

export default ({ mode }) => ({
  plugins:
    mode === 'baseline'
      ? []
      : [
          betterCSR({
            mode: ['analyze', 'explicit'].includes(mode)
              ? mode
              : (process.env.AQ_MODE ?? 'analyze'),
            approve: {
              entry: 'main.js',
              route: '/',
              binding: 'catalog',
              publicRead: true,
            },
          }),
        ],
})
