import type { Plugin } from 'vite'
export type { CriticalRequestInit } from './fetch.js'

export type BetterCSREntry = 'main.js' | 'main.ts' | 'main.tsx'
export type BetterCSRMode = 'off' | 'analyze' | 'explicit'
export interface BetterCSRApproval {
  entry: BetterCSREntry
  /** Exact page pathname, without a query or fragment. */
  route: `/${string}`
  /** Legacy binding approval. Omit to require critical: true. */
  binding?: string
  publicRead: true
}
export interface BetterCSRAdapters {
  axios?: boolean
  react?: boolean
  query?: boolean
}
export type BetterCSRRendering =
  | { mode: 'native' | 'loader' | 'skeleton'; inlineStyles?: boolean }
  | {
      mode: 'static' | 'shell'
      public: true
      title: string
      summary: string
      inlineStyles?: boolean
    }
export type BetterCSRDecision =
  | 'analyze-only'
  | 'selected'
  | 'emitted'
  | 'policy-denied'
  | 'budget'
  | 'missing-integration'
  | 'unknown-binding-or-import'
  | 'unknown-service'
  | 'not-first-demand'
  | 'http-contract'
  | 'unsupported-document'
  | 'render-failed'

export interface BetterCSRReport {
  entry?: BetterCSREntry
  line?: number
  startupCandidate?: boolean
  critical?: boolean
  binding?: string
  endpoint?: string
  client?: 'axios' | '@tanstack/react-query'
  owner?: 'fetch' | 'axios' | 'query' | 'react'
  strategy?: 'native' | 'microbundle' | 'fetch'
  decision?: BetterCSRDecision
  launcherGzip?: number
  moduleGzip?: number
  document?: BetterCSRRendering['mode']
  gzipDelta?: number
}

export interface BetterCSROptions {
  /** Defaults to analyze. Use explicit to enable approved requests. */
  mode?: BetterCSRMode
  approve?: BetterCSRApproval
  adapters?: BetterCSRAdapters
  /** Axios client budget in gzip bytes. Defaults to 12288. */
  moduleBudget?: number
  strict?: boolean
  rendering?: BetterCSRRendering
  onReport?: (report: BetterCSRReport) => void
}

export default function betterCSR(options?: BetterCSROptions): Plugin
