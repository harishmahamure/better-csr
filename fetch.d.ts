/** Import this declaration in the browser project to mark public Fetch calls. */
declare global {
  interface RequestInit {
    /** Opt this eligible public read into early loading. Use a literal boolean. */
    critical?: boolean
  }
  interface Window {
    __BETTER_CSR_DISABLED__?: boolean
    __BETTER_CSR_DIAGNOSTICS__?: boolean
  }
}

export interface CriticalRequestInit extends RequestInit {
  critical: true
  credentials: 'omit'
  redirect: 'error'
}
