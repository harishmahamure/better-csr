import type { Plugin } from 'vite'

export interface BetterCSROptions {
  mode?: 'off' | 'analyze' | 'explicit'
  approve?: { entry: 'main.js'; route: string; binding?: string; publicRead: true }
  adapters?: { axios?: boolean; react?: boolean; query?: boolean }
  moduleBudget?: number
  strict?: boolean
  rendering?:
    | { mode: 'native' | 'loader' | 'skeleton'; inlineStyles?: boolean }
    | {
        mode: 'static' | 'shell'
        public: true
        title: string
        summary: string
        inlineStyles?: boolean
      }
  onReport?: (report: {
    entry?: string
    line?: number
    startupCandidate?: boolean
    critical?: boolean
    binding?: string
    endpoint?: string
    client?: string
    owner?: string
    strategy?: string
    decision?: string
    launcherGzip?: number
    moduleGzip?: number
    document?: string
    gzipDelta?: number
  }) => void
}

export default function betterCSR(options?: BetterCSROptions): Plugin
