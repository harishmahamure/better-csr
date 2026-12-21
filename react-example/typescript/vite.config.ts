import { defineConfig } from 'vite'
import betterCSR, { type BetterCSROptions } from '@harishmahamure/better-csr/vite'

const options = {
  mode: 'explicit',
  strict: true,
  rendering: { mode: 'native', inlineStyles: true },
  adapters: { react: true },
  approve: { entry: 'main.tsx', route: '/', publicRead: true },
} satisfies BetterCSROptions

export default defineConfig({ publicDir: '../public', plugins: [betterCSR(options)] })
