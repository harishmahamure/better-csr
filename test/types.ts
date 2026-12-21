import betterCSR, {
  type BetterCSRReport,
  type CriticalRequestInit,
} from '@harishmahamure/better-csr'
import type { BetterCSROptions } from '@harishmahamure/better-csr/vite'

const options: BetterCSROptions = {
  mode: 'explicit',
  approve: { entry: 'main.ts', route: '/', publicRead: true },
  onReport(row: BetterCSRReport) {
    console.log(row.decision, row.endpoint)
  },
}
betterCSR(options)
fetch('/api/list.json', {
  critical: true,
  credentials: 'omit',
  redirect: 'error',
} satisfies CriticalRequestInit)
// @ts-expect-error Only boolean markers are supported.
fetch('/api/list.json', { critical: 'true' })
// @ts-expect-error An approved route must be a pathname.
betterCSR({ approve: { entry: 'main.ts', route: 'relative', publicRead: true } })
// @ts-expect-error Static rendering requires public content.
betterCSR({ rendering: { mode: 'static' } })
// @ts-expect-error Unsupported mode.
betterCSR({ mode: 'automatic' })

import type {} from '@harishmahamure/better-csr/axios'
import axios from 'axios'
axios.get('/api/list.json', { critical: true })
// @ts-expect-error Axios markers must also be boolean.
axios.get('/api/list.json', { critical: 'true' })
