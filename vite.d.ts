import type { Plugin } from 'vite'
export type { CriticalRequestInit } from './fetch.js'

export type BetterCSREntry = `${string}.${'js' | 'jsx' | 'ts' | 'tsx'}`
export type BetterCSRMode = 'off' | 'analyze' | 'explicit'
export interface BetterCSRApproval {
  entry: BetterCSREntry
  /** Exact pathname or final numeric /:id with matching approved endpoint templates. */
  route: `/${string}`
  /** Legacy binding approval. Omit to require critical: true. */
  binding?: string
  endpoints?: readonly `/api/${string}`[]
  publicRead: true
}
export interface BetterCSRPage extends BetterCSRApproval {
  html: `${string}.html`
  maxConcurrent?: number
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
  | 'request-limit'
  | 'missing-integration'
  | 'unknown-binding-or-import'
  | 'unknown-service'
  | 'not-first-demand'
  | 'http-contract'
  | 'unsupported-document'
  | 'render-failed'

export interface BetterCSRReport {
  html?: string
  route?: string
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

export interface BetterCSRManifest {
  version: 1
  routes: { route: string; html: string; entry: BetterCSREntry; requests: string[] }[]
}
export interface BetterCSROptions {
  /** Defaults to analyze. Use explicit to enable approved requests. */
  mode?: BetterCSRMode
  enabled?: boolean
  /** Early starts per page, 1–8. Excess calls stay native. */
  requests?: { maxConcurrent?: number }
  approve?: BetterCSRApproval
  /** Mutually exclusive with approve. One rule per HTML input. */
  pages?: readonly BetterCSRPage[]
  adapters?: BetterCSRAdapters
  /** Axios client budget in gzip bytes. Defaults to 12288. */
  moduleBudget?: number
  strict?: boolean
  rendering?: BetterCSRRendering
  onManifest?: (manifest: BetterCSRManifest) => void
  onReport?: (report: BetterCSRReport) => void
}

export default function betterCSR(options?: BetterCSROptions): Plugin
