import 'axios'

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Opt this eligible public GET into early loading. */
    critical?: boolean
  }
}
