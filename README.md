# Better CSR API guide

`@harishmahamure/better-csr/vite` can start approved public GET requests while the
browser parses HTML. Your app receives the same promise when it calls
`fetch`. You still own response parsing, rendering and error handling.

[Documentation and benchmark video](https://harishmahamure.github.io/better-csr/)

## Production contract under verification

This checkout is undergoing v1 hardening. See the [readiness report](READINESS.md) before rollout. The published 1.0.0 package predates these checks.

The target is Node 26 and Vite 8.4.0 production builds using JS, TS, JSX or TSX, static HTML routes, and native Fetch. Start in the default analysis mode. Approve only bounded, public responses that are identical for all users, tenants, permissions and languages. Fetch can send browser metadata even with credentials omitted. Never approve consent-dependent work, secrets, personalized data, authentication initialization or endpoints with side effects. Approved paths appear in HTML. Audit CDN cache keys, redirects and the final HTML after any deployment rewrite.

Keep requests with caller signals, conditional execution, event handlers, Suspense, transitions, hydration, lazy components, providers or uncertain mounting in application code. Only the documented React entry shapes with matching React DOM qualify. Development uses native execution. A public response may arrive before the application loads. Large bodies may buffer in memory. Exclude streams, SSE and unbounded responses. A claim transfers the original promise once, including rejection. The application owns body consumption, cancellation and any retries.

Before parsing, opt out using the documented global flag where necessary. To revoke pending work, set `globalThis.__BETTER_CSR_DISABLED__ = true` and dispatch `new Event('better-csr:disable')` on window. Browser language changes also invalidate pending claims. Neither mechanism retracts bytes already sent or cancels a claimed response. Application permission changes need an explicit signal. For rollback, set `mode: 'off'`, rebuild, deploy HTML and hashed assets together and invalidate stale HTML. Retain older assets while cached documents refer to them. A changed inline launcher now fails strict verification or falls back to native execution. Run HTML rewrites before Better CSR and refresh CSP hashes after rebuilding.

**Experimental** features include numeric route parameters, request graphs, shared parsed results, Axios, TanStack Query, skeletons, critical CSS and prerendering. Their examples below describe opt-in behavior. Other frameworks and predictive navigation are deferred.

## Quick start with React

### 1. Install in your Vite app

```sh
npm install -D @harishmahamure/better-csr
```

This example uses an ESM Vite 8.4.0 client build served from `/`. The effect adapter supports the tested patterns with matching React and React DOM **18.3.1** or **19.3.0**.
For TypeScript, see the Fetch, Axios and React Query examples below.

### 2. Configure vite.config.js

```js
import betterCSR from '@harishmahamure/better-csr/vite'

export default {
  plugins: [
    betterCSR({
      mode: 'explicit',
      adapters: { react: true },
      approve: { entry: 'main.js', route: '/', publicRead: true },
    }),
  ],
}
```

### 3. Set up index.html

Use one module script with quoted type and src attributes. React mounts in `main` in this example.
The empty div is the insertion point for the optional loader.

```html
<!doctype html>
<html lang="en">
  <head>
    <title>Products</title>
  </head>
  <body>
    <div id="root"></div>
    <main></main>
    <script type="module" src="/main.js"></script>
  </body>
</html>
```

### 4. Mark the request in main.js

For local testing, save `[{"name":"Travel mug"}]` in `public/api/products.json`.
Replace the sample with your own anonymous JSON endpoint when integrating.
Never mark a request that needs cookies, sign-in, user consent or private data.

```js
import { createElement, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

function Catalog() {
  const [products, setProducts] = useState(null)
  useEffect(() => {
    const catalog = fetch('/api/products.json', {
      critical: true,
      credentials: 'omit',
      redirect: 'error',
    })
    catalog
      .then((response) => {
        if (!response.ok) throw new Error('Catalog unavailable')
        return response.json()
      })
      .then((rows) => setProducts(rows.map((item) => item.name)))
      .catch(() => setProducts('error'))
  }, [])

  return createElement(
    'section',
    {
      ref: (node) => {
        if (node && products !== null) window.dispatchEvent(new Event('aq:commit'))
      },
    },
    products === null
      ? document.getElementById('aq-loader')
        ? null
        : 'Loading products…'
      : products === 'error'
        ? 'Catalog unavailable'
        : products.join(', ') || 'No products',
  )
}

createRoot(document.querySelector('main')).render(createElement(Catalog))
```

The `aq:commit` event is only needed if you enable the built-in loader or skeleton.

### 5. Check it in your browser

```sh
npx vite build
npx vite preview
```

Open the printed URL at `/`. In DevTools → Network, disable caching and reload.
Filter by `products.json`. You should see **one GET** starting during HTML
parsing. React reuses that request when it mounts.

The plugin runs during `vite build`. The Vite dev server skips this optimization.

## betterCSR(options)

Import the default export from `@harishmahamure/better-csr/vite` and add
the returned plugin to Vite's `plugins` array.

| Option         | Default     | Usage                                                                                                       |
| -------------- | ----------- | ----------------------------------------------------------------------------------------------------------- |
| `mode`         | `'analyze'` | Inspect calls, enable approved requests with `'explicit'`, or disable with `'off'`.                         |
| `approve`      | unset       | Approve a page and its public reads for early loading.                                                      |
| `adapters`     | `{}`        | Enable `react`, `axios` or `query` individually with `true`. Native Fetch needs no adapter.                 |
| `strict`       | `false`     | Fail an explicit build if the analyzed entry cannot satisfy the approval. Also fail on Axios budget errors. |
| `moduleBudget` | `12288`     | Maximum gzip bytes for the Axios client chunk and its static imports.                                       |
| `rendering`    | unset       | Configure HTML output separately from request selection.                                                    |
| `onReport`     | unset       | Receive build decisions one row at a time.                                                                  |

### What does `explicit` mean?

`explicit` tells Better CSR to start **only approved requests** during
HTML parsing. In the example above, these fields identify the request.

| Option       | What to enter                                                                        |
| ------------ | ------------------------------------------------------------------------------------ |
| `entry`      | Project-relative JS, JSX, TS or TSX path such as `src/index.ts`                      |
| `route`      | The page that needs the data, here `/`. A query string or hash skips early fetching. |
| `publicRead` | Set to `true` only if anonymous visitors can safely request this data.               |

### Multiple public reads

Keep existing configurations for one early request. To enable parallel reads, review each endpoint for anonymous use even when the page never mounts. Only approve bounded, repeatable reads that need no consent, cookies, authorization, tenant context or runtime initialization.

```js
betterCSR({
  mode: 'explicit',
  approve: {
    entry: 'src/start.ts',
    route: '/',
    publicRead: true,
    endpoints: ['/api/products', '/api/stores'],
  },
  requests: { maxConcurrent: 2 },
})
```

At the start of the approved entry, use consecutive single-binding declarations.

```ts
const options = { critical: true, credentials: 'omit', redirect: 'error' } as const
const products = fetch('/api/products', options)
const stores = fetch('/api/stores', options)
```

Use TypeScript for this example. Remove `as const` in JavaScript. The optional exact endpoint list enables extensionless paths, simple string templates and literal options constants for direct Fetch. Omit the list to keep the original inline options and literal JSON path rules. An empty list denies all starts. The flag alone cannot change Fetch credential or redirect defaults.

The limit accepts integers 1–8 and caps early starts on the approved page. Excess calls report `request-limit` and execute normally. No queue delays application work. Each source call gets a separate one-use promise, even at identical URLs. Unknown statements end the prefix. Legacy binding approval, services and adapters still select at most one. Set `enabled: false` to disable the plugin. Strict mode now rejects a missing approved entry.

Run `npx vite build parallel && npx vite preview parallel` from the repository after installing dependencies. Use `--mode baseline` on the build for comparison. A nested absolute Vite base such as `/store/` requires an approved pathname under that base. API paths stay origin-relative. Microbundles and document rendering require the root base.

### HTML compatibility

Use a single module entry. Existing Fetch hints (`<link as="fetch">`) disable early dispatch for the whole document because the compiler cannot prove credential matching or reuse. Font preloads remain in place. If a later HTML hook adds a script or wraps the entry in a template or comment, Better CSR skips the launcher or reports an error in strict mode. Run HTML edits before the final bundle check. Changes made after that check are outside its coverage.

Deploy matching HTML and JavaScript together. If an old launcher and a new bundle disagree about a request key, the application fetches normally. The old request may already have reached the server.

### Multiple HTML pages

For a Vite build with several HTML inputs, replace `approve` with `pages`. Configure the same files in Vite's build inputs. The plugin leaves unlisted pages alone.

```js
betterCSR({
  mode: 'explicit',
  strict: true,
  pages: [
    {
      html: 'index.html',
      entry: 'home.js',
      route: '/',
      publicRead: true,
      endpoints: ['/api/products.json'],
    },
    {
      html: 'stores/index.html',
      entry: 'stores/main.js',
      route: '/stores/',
      publicRead: true,
      endpoints: ['/api/stores.json'],
      maxConcurrent: 2,
    },
  ],
  onManifest(manifest) {
    console.log(JSON.stringify(manifest))
  },
})
```

Each rule needs a unique HTML file, entry and page pathname or approved numeric pattern. A page limit overrides the global early-start limit. Include the deployment base in the pathname. A trailing slash matters. A query or fragment disables the early request. This applies to document loads. Client-side route transitions stay under application control.

`onManifest` receives a version 1 build summary with routes sorted by pathname. Each row has `route`, `html`, `entry` and the approved `requests` in source order. It runs for explicit builds only and writes no files. Strict builds reject a missing configured input or missing output bootstrap. Review paths before publishing reports. The optional rendering helper still targets the root index document only.

From the checkout, run `npx vite build multi-page && npx vite preview multi-page`. Visit the home page, Stores and Other. The third page is the native control.

### Numeric product routes (experimental)

For a direct document visit such as `/products/42`, explicitly approve both templates in the Vite plugin.

```js
betterCSR({
  mode: 'explicit',
  approve: {
    entry: 'main.js',
    publicRead: true,
    route: '/products/:id',
    endpoints: ['/api/products/:id.json'],
  },
})
```

Use the matching segment in the entry.

```js
const id = location.pathname.split('/')[2]
const product = fetch(`/api/products/${id}.json`, {
  critical: true,
  credentials: 'omit',
  redirect: 'error',
})
```

Only direct Fetch calls with the verified segment expression or its leading `const` binding qualify. The final `:id` must consist of 1–16 ASCII digits. Leading zeros are preserved. Extra segments, encoded characters, query strings and fragments prevent early dispatch. The browser checks the original pathname again at adoption. The original application still runs on unsupported paths and must handle them itself. Only use a template when every matching ID is safe for anonymous, consent-free reads. Never approve a private account or tenant identifier.

For a nested base, include all segments in the approved route and adjust the split index accordingly. Static hosting must serve the page for deep links. This feature does not intercept client-side navigation.

### Sharing, cancellation and dependencies (experimental)

The optional `@harishmahamure/better-csr/requests` export runs in your application. Declare a graph per navigation, with a separate instance for every authentication, tenant or locale context. Concurrent reads of the same task share its parsed result. Plain Fetch calls remain independent. The graph imports no framework and adds no code to the HTML launcher.

```js
import { createRequestGraph } from '@harishmahamure/better-csr/requests'

const navigation = new AbortController()
const panel = new AbortController()
const graph = createRequestGraph(
  {
    product: {
      async run({ signal }) {
        const response = await fetch('/api/products/42.json', { signal })
        if (!response.ok) throw new Error('Product unavailable')
        return response.json()
      },
    },
    category: {
      dependsOn: ['product'],
      async run({ signal, dependencies }) {
        const id = dependencies.product.categoryId
        if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid category')
        const response = await fetch(`/api/categories/${id}.json`, { signal })
        if (!response.ok) throw new Error('Category unavailable')
        return response.json()
      },
    },
  },
  { signal: navigation.signal, maxConcurrent: 4, timeoutMs: 10000 },
)
const summary = graph.read('category')
const details = graph.read('category', panel.signal)
panel.abort()
const results = await Promise.allSettled([summary, details])
graph.dispose()
```

- Tasks start on demand. Dependencies finish before the downstream task occupies a slot. Failures reject dependent readers. Independent tasks continue.
- One consumer can abort without affecting another. The last cancellation aborts the task signal. Pass this signal to Fetch or your HTTP client. A navigation abort or `graph.dispose()` cancels the whole graph.
- Read results are shared by reference. Treat them as immutable. Return parsed data and keep response parsing and HTTP error policy in your code. Raw Fetch responses and streams are unsupported. No automatic cloning, retries or cache of settled results.
- Limits are 32 tasks, depth 8, 1–8 concurrent task functions and 1–60000 ms per task. Deadlines include dependencies and queue time. Work ignoring its signal continues occupying a slot until it settles. Timers may run late in suspended tabs.
- Duplicate, cyclic and missing dependencies fail validation. Do not call back into the same graph from a task. Declare dependencies explicitly. TypeScript infers each read result and exposes dependency values as unknown for validation.

Try `npx vite build react-sharing && npx vite preview react-sharing` with network throttling. Two React roots read one pending catalog task. Hide either reader to cancel its subscription. Hiding both aborts a pending fetch. Showing a reader after settlement starts a fresh read. This example runs the graph entirely in the application without HTML injection.

Run `npx vite build dynamic && npx vite preview dynamic` in the repository and visit `/products/1`. The example hands an approved early product response to a graph, then loads one category for two consumers. Use network throttling to try **Cancel details** before the category resolves. Build with `--mode baseline` to compare native startup.

### Which calls start early?

Without `approve.binding`, the plugin requires a literal `critical: true`
on the request. The marker is build-time metadata. It does not set an HTTP
header or change browser network priority.

| Request options              | Behavior                                                           |
| ---------------------------- | ------------------------------------------------------------------ |
| `critical: true`             | Start early if the request, page and approval pass the checks.     |
| `critical: false` or omitted | Run at the usual time.                                             |
| `critical: someVariable`     | Unsupported. The build never evaluates application code to decide. |

Place the flag in the fetch options inside a React effect, vanilla entry,
supported local service or TanStack Query `queryFn`. For supported Axios
calls, add it to the second argument of `.get()` alongside any existing
options. Keep the other required request settings. The marker cannot
promote a click handler, conditional request or unsupported page.

**Migrating from binding approval?** Remove `binding` from `approve` and
mark the request itself. Existing configurations with `binding: 'catalog'`
still allow an unmarked matching variable. An explicit `critical: false`
disables early loading even with that legacy configuration.

With `strict: true`, an ineligible approved request fails the build so you
can catch a typo or unsupported effect before shipping.

To inspect requests first, try `mode: 'analyze'` (the default). It reports
candidates without starting requests early. Use `mode: 'off'` to disable the plugin.

## TypeScript examples

Choose **one** entry below. Each example uses the same `/api/products.json`
array from the quick start. Set the module script in `index.html` to match
the entry, for example `<script type="module" src="/main.tsx"></script>`.
Keep a single empty `<main></main>` for the result.

Use TypeScript with `"strict": true`, `"module": "ESNext"` and
`"moduleResolution": "Bundler"`. For TSX, add `"jsx": "react-jsx"` and
install `@types/react` and `@types/react-dom`. Include the type-only import
shown in each example in your entry or a shared `env.d.ts`. It adds
`critical?: boolean` to the client options without importing Vite in the browser.

| Client                   | Entry      | `adapters`                     | Put `critical: true` on           |
| ------------------------ | ---------- | ------------------------------ | --------------------------------- |
| React Query `useQuery`   | `main.tsx` | `{ react: true, query: true }` | The fetch inside `queryFn`        |
| React `useEffect`        | `main.tsx` | `{ react: true }`              | The first fetch inside the effect |
| Fetch                    | `main.ts`  | `{}`                           | The first fetch                   |
| QueryClient `fetchQuery` | `main.ts`  | `{ query: true }`              | The fetch inside `queryFn`        |
| Axios                    | `main.ts`  | `{ axios: true }`              | The GET options                   |
| Local service            | `main.ts`  | `{}`                           | The fetch in the service          |

### Typed vite.config.ts

This configuration is for React Query. Change `entry` and `adapters`
together using the table. For Axios also set `moduleBudget: 32768` to
allow the larger client bundle.

```ts
import { defineConfig } from 'vite'
import betterCSR, { type BetterCSROptions } from '@harishmahamure/better-csr/vite'

const options = {
  mode: 'explicit',
  strict: true,
  approve: { entry: 'main.tsx', route: '/', publicRead: true },
  adapters: { react: true, query: true },
  onReport(row) {
    if (row.startupCandidate) console.log(row.entry, row.endpoint, row.decision)
  },
} satisfies BetterCSROptions

export default defineConfig({ plugins: [betterCSR(options)] })
```

### React Query with useQuery (experimental)

Install `@tanstack/react-query@5.90.12` and use React and React DOM
19.3.0. Better CSR supplies the early response to `queryFn`. React Query
still manages the cache, retries and later refetches. Use the inline decoder shown below. A literal query key can contain 1–8 primitive parts, starting with a string and followed by strings, safe integers or booleans.

For a fresh QueryClient the adapter also recognizes `prefetchQuery` and `ensureQueryData`, with a later `getQueryData` lookup. Optional supported settings include literal nonnegative integer `staleTime` and `gcTime`, `retry: false`, `enabled: true` and boolean refetch-on-mount, window-focus and reconnect flags. Options stay in the library. Disabled, dynamic and custom-retry queries remain native. See the repository fixture `clients/prefetch`.

```tsx
// react-query/main.tsx
import type {} from '@harishmahamure/better-csr/fetch'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'

type Product = { name: string }
const client = new QueryClient()

function Catalog() {
  const products = useQuery<Product[]>({
    queryKey: ['products'],
    queryFn: () =>
      fetch('/api/products.json', { critical: true, credentials: 'omit', redirect: 'error' }).then(
        (response) => response.json(),
      ),
  })
  return (
    <p>
      {products.isError
        ? 'Request failed'
        : (products.data?.map((p) => p.name).join(', ') ?? 'Loading…')}
    </p>
  )
}

createRoot(document.querySelector('main')!).render(
  <QueryClientProvider client={client}>
    <Catalog />
  </QueryClientProvider>,
)
```

The supported Query decoder calls `response.json()` directly. Fetch resolves
on HTTP errors, so a 4xx response containing JSON can still reach the cache.
If you need a custom status check or schema parser, keep that query on
its normal schedule or use the effect example below. A generic type
describes the expected data without validating the response at runtime.

### React with useEffect

```tsx
// effect/main.tsx
import type {} from '@harishmahamure/better-csr/fetch'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

type Product = { name: string }

function Catalog() {
  const [message, setMessage] = useState<string>('Loading…')
  useEffect(() => {
    const products = fetch('/api/products.json', {
      critical: true,
      credentials: 'omit',
      redirect: 'error',
    })
    products
      .then(async (response) => {
        if (!response.ok) throw new Error('Request failed')
        const rows: Product[] = await response.json()
        setMessage(rows.map((row) => row.name).join(', ') || 'No products')
      })
      .catch(() => setMessage('Request failed'))
  }, [])
  return <p>{message}</p>
}

createRoot(document.querySelector('main')!).render(<Catalog />)
```

See the [complete typed directory](react-example/typescript/) for runtime
validation of a users response.

### Native Fetch

```ts
// fetch/main.ts
import type { CriticalRequestInit } from '@harishmahamure/better-csr/fetch'

type Product = { name: string }
const products = fetch('/api/products.json', {
  critical: true,
  credentials: 'omit',
  redirect: 'error',
} satisfies CriticalRequestInit)

const main = document.querySelector('main')!
products
  .then(async (response) => {
    if (!response.ok) throw new Error('Request failed')
    const rows: Product[] = await response.json()
    main.textContent = rows.map((p) => p.name).join(', ')
  })
  .catch(() => {
    main.textContent = 'Request failed'
  })
```

### TanStack Query with fetchQuery (experimental)

```ts
// query/main.ts
import type {} from '@harishmahamure/better-csr/fetch'
import { QueryClient } from '@tanstack/react-query'

type Product = { name: string }
const client = new QueryClient()
const products = client.fetchQuery<Product[]>({
  queryKey: ['products'],
  queryFn: () =>
    fetch('/api/products.json', { critical: true, credentials: 'omit', redirect: 'error' }).then(
      (response) => response.json(),
    ),
})
const main = document.querySelector('main')!
products
  .then((rows) => {
    main.textContent = rows.map((p) => p.name).join(', ')
  })
  .catch(() => {
    main.textContent = 'Request failed'
  })
```

### Axios GET (experimental)

Install `axios@1.18.1`. Keep the anonymous Fetch adapter settings exactly
as shown. The Axios type import is separate so Fetch users need no Axios dependency.

```ts
// axios/main.ts
import type {} from '@harishmahamure/better-csr/axios'
import axios from 'axios'

type Product = { name: string }
const products = axios.get<Product[]>('/api/products.json', {
  critical: true,
  adapter: 'fetch',
  withCredentials: false,
  withXSRFToken: false,
  fetchOptions: { redirect: 'error' },
})
const main = document.querySelector('main')!
products
  .then(({ data }) => {
    main.textContent = data.map((p) => p.name).join(', ')
  })
  .catch(() => {
    main.textContent = 'Request failed'
  })
```

Axios loads a small client module before it can issue the early GET.
If your application reaches the call first, the original Axios request runs once.

Direct and reviewed configured GET calls may specify a literal `responseType` of `json`, `text`, `blob` or `arraybuffer`. An optional literal `headers` object may contain only `Accept` with value `application/json` or `text/plain`. Axios retains response and error transformations. Requests with custom timeouts, signals, interceptors, serializers, authorization or streaming options stay native. See `clients/text` for a working example. Use `AQ_MODE=explicit npx vite build clients/text` or substitute `clients/prefetch`, then preview the same Vite root.

### Shared Axios client (experimental)

Use the same Axios adapter and budget as above. Enable
`allowImportingTsExtensions` and `noEmit` for the explicit `.ts` import.
Keep the shared client free of interceptors, credentials and user-specific defaults.

```ts
// configured/client.ts
import axios from 'axios'
export default axios.create({
  adapter: 'fetch',
  withCredentials: false,
  withXSRFToken: false,
  fetchOptions: { redirect: 'error' },
})
```

```ts
// configured/main.ts
import type {} from '@harishmahamure/better-csr/axios'
import client from './client.ts'
type Product = { name: string }
const products = client.get<Product[]>('/api/products.json', { critical: true })
const main = document.querySelector('main')!
products
  .then(({ data }) => {
    main.textContent = data.map((p) => p.name).join(', ')
  })
  .catch(() => {
    main.textContent = 'Request failed'
  })
```

### Local service

Keep these two files together. Enable `allowImportingTsExtensions` with
`noEmit` in your TypeScript configuration.

```ts
// service/products.ts
import type {} from '@harishmahamure/better-csr/fetch'

export function loadProducts(): Promise<Response> {
  return fetch('/api/products.json', { critical: true, credentials: 'omit', redirect: 'error' })
}
```

```ts
// service/main.ts
import { loadProducts } from './products.ts'

type Product = { name: string }
const products = loadProducts()
const main = document.querySelector('main')!
products
  .then(async (response) => {
    if (!response.ok) throw new Error('Request failed')
    const rows: Product[] = await response.json()
    main.textContent = rows.map((p) => p.name).join(', ')
  })
  .catch(() => {
    main.textContent = 'Request failed'
  })
```

### Verify your TypeScript build

Run `npx tsc --noEmit`, then `npx vite build` and `npx vite preview`.
Look for `selected` in the build log and one initial GET in the Network
panel. Vite removes type annotations before analysis. Each request still
has to match a supported runtime pattern.

The package exports `BetterCSROptions`, `BetterCSRApproval`, `BetterCSREntry`,
`BetterCSRAdapters`, `BetterCSRMode`, `BetterCSRRendering`, `BetterCSRReport`
and `BetterCSRDecision` from the package root and the `/vite` entry.

## rendering options (experimental)

Set `rendering` inside `betterCSR({ ... })` in explicit mode.

| `rendering.mode` | Result                                                                   |
| ---------------- | ------------------------------------------------------------------------ |
| `'native'`       | Keep your HTML and optionally inline CSS.                                |
| `'loader'`       | Insert a status message and recovery link before the empty root div.     |
| `'skeleton'`     | Add three decorative bars to the loader. Style them with `#aq-loader i`. |
| `'static'`       | Generate a public heading and summary at build time.                     |
| `'shell'`        | Add a loading region to the public heading and summary.                  |

For CSS, use `rendering: { mode: 'loader', inlineStyles: true }`.
This inlines one eligible stylesheet in full, up to 5 KiB gzip. Multiple
stylesheets, external references and unsupported syntax keep CSS external.

Static and shell rendering require React and React DOM **19.3.1**, a separate
setup from the React effect example. Provide public plain text up to 512
characters per field, for example
`rendering: { mode: 'static', public: true, title: 'Shop', summary: 'Our catalog' }`.

## Customize the loading screen (experimental)

### Style the built-in loader

Add `rendering: { mode: 'loader' }` alongside `approve` in the plugin options.
Keep an empty `<div id="root"></div>` in `index.html`. Better CSR inserts
the loader immediately before it. Add these rules to a stylesheet linked
from the document head so they apply before React starts.

```css
#aq-loader {
  display: grid;
  min-height: 100svh;
  place-content: center;
  gap: 1rem;
  text-align: center;
  background: #f4f7ff;
  color: #20356b;
  font: 600 1rem system-ui;
}
```

Tell the loader when React has rendered the result. Add this ref to the
element returned by your component. Here `products` starts as `null` and
becomes an array or `'error'` when the request finishes.

```js
ref: (node) => {
  if (node && products !== null) window.dispatchEvent(new Event('aq:commit'))
}
```

The event removes the loader, including on empty results and errors.
See the React quick start above for the ref in context.

### Use your own text and HTML

The [React directory](react-example/main.js) uses a custom People welcome
screen with three animated initials. It respects reduced motion preferences.
Its HTML lives outside the React mount point. Set
`rendering: { mode: 'native', inlineStyles: true }` to deliver the eligible
welcome styles in HTML, or leave rendering unset for an external stylesheet.

For a branded message, keep `mode: 'explicit'`.
Add your own element in `index.html` outside React's mount point.

```html
<aside id="catalog-loader" role="status">
  <strong>Northwind</strong>
  <p>Loading today’s products…</p>
</aside>
<div id="root"></div>
<main></main>
<script type="module" src="/main.js"></script>
```

Use `#catalog-loader` for your CSS. In the previous ref, replace the event
dispatch with direct removal because your app owns this element.

```js
ref: (node) => {
  if (node && products !== null) document.getElementById('catalog-loader')?.remove()
}
```

While `products === null`, skip React's loading message if
`document.getElementById('catalog-loader')` exists. The built-in slow-loading
message and retry link apply only to the built-in loader.

## onReport and troubleshooting

### Preview the candidates

Before approving anything, use this configuration in `vite.config.js`.
Run `npx vite build`. Analysis reads the code without calling your API or
changing when the browser fetches data.

```js
import betterCSR from '@harishmahamure/better-csr/vite'

export default {
  plugins: [
    betterCSR({
      mode: 'analyze',
      adapters: { react: true },
      onReport(row) {
        if (row.startupCandidate) {
          console.log(row.entry, row.line, row.owner, row.binding, row.endpoint)
        }
      },
    }),
  ],
}
```

The [React directory](react-example/main.js) produces this output.

```text
main.js 7 react catalog /api/users.json
```

Here `catalog` is the JavaScript variable, even though the endpoint returns
users. Confirm the page needs those users immediately and the data is public.
Mark the fetch with `critical: true` and use the explicit configuration
in step 2. The report exposes the literal flag as `row.critical`. The normal Vite build log also shows the candidate without an
`onReport` callback.

### Does it check every page and API?

No. The plugin reads source code during a build. It never visits pages,
records browser traffic or scans a backend for endpoints.

| Where the request lives                                     | What Better CSR can recognize                                                                                                                             |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vanilla `main.js`                                           | A direct `const catalog = fetch(...)` as the first statement, without imports or an ambiguous fetch binding. Additional starts require an explicit limit. |
| React `main.js`                                             | With `adapters.react`, the first fetch in a supported component's mount effect.                                                                           |
| Local service                                               | One local named or default import, called immediately with no arguments. See the service rules below.                                                     |
| Axios or TanStack Query                                     | Specific patterns require the corresponding opt-in adapter. Enabling React alone does not enable these clients.                                           |
| Other pages, lazy routes, child components and custom hooks | No recursive route or component scan. A request inside an imported `ProductsPage.jsx` is outside the current analysis.                                    |
| Multiple APIs on one page                                   | One by default. Opt into consecutive direct Fetch calls with `requests.maxConcurrent`.                                                                    |

Setting `route: '/products'` limits early fetching to a direct load of
`/products`. It does not tell Vite to discover a products page. Navigating
there with a client-side router does not run the HTML launcher again.

### Why was my request skipped?

Use `onReport: (row) => console.log(row)` to see all decisions. Reports
describe recognized call sites, so an empty report does not mean your app
has no API calls. `startupCandidate` describes the source pattern and page
eligibility. Only `decision: 'selected'` means the build chose the request.

| Decision                                         | What to check                                                                                                                                                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `analyze-only`                                   | Review the candidate and switch to explicit mode if appropriate.                                                                                                                                                   |
| `policy-denied`                                  | Check the critical marker, entry, route and public-read flag.                                                                                                                                                      |
| `http-contract`                                  | Use a literal path like `/api/products.json` with `critical: true`, `credentials: 'omit'` and `redirect: 'error'`. Only explicitly approved numeric templates support dynamic paths. Query parameters stay native. |
| `not-first-demand`                               | A later or event-driven fetch stays in the application.                                                                                                                                                            |
| `unknown-binding-or-import` or `unknown-service` | The plugin could not verify the imports, fetch binding or service implementation.                                                                                                                                  |
| `missing-integration`                            | Check the client adapter, package version and call pattern.                                                                                                                                                        |
| `unsupported-document`                           | Use a single module script with quoted type and src in the approved document. Avoid extra attributes, comments and base tags.                                                                                      |
| `budget`                                         | The generated launcher exceeded its size limit.                                                                                                                                                                    |

### Local service boundaries

Use one local import and call it immediately. Named and default exports, arrow functions and explicit single re-exports are recognized through up to four local files, including nested directories and Vite aliases such as `@/services`. Both the source and transformed modules must have the same supported contract. Only synchronous zero-argument functions returning the eligible read or its direct JSON chain qualify. Side effects, additional exports, cycles, dependencies outside the project and unresolved contracts stay native.

### React Strict Mode

Production effect fixtures cover React and React DOM 18.3.1 and 19.3.0. One unconditional `StrictMode` wrapper with one component child is supported. The root may use `document.getElementById('catalog')` with a unique literal container such as `<main id="catalog"></main>`. The ID must be the container’s only attribute. The plugin never invokes the component. It offers the request to the first effect execution. Subsequent mounts own their own requests. Vite development keeps the normal React effect replay behavior.

For React 18 run `npm ci --prefix react18-example` then `npx vite build react18-example && npx vite preview react18-example`. For React 19 install with `npm ci --prefix clients` and use `clients/strict` as the Vite root. Both use local fixture data.

The React effect adapter expects the two imports shown in the working
example, one component function and a `createRoot(document.querySelector('main'))`
mount. The component has one literal initial state, one unconditional
`useEffect(..., [])` and a return statement. Additional hooks, wrappers
or imports can prevent a match. Keep private or user-dependent requests
in the app even if that means skipping the optimization.

### What happens in the browser?

1. The build inserts a small script into the HTML and updates the approved
   call site to check for an existing request.
2. While parsing the HTML, the browser checks the exact route and starts
   the anonymous GET. The React bundle can download at the same time.
3. The mount effect claims the pending or completed promise once. React
   handles success and failure as usual. Later refreshes make fresh requests.
4. If the launcher cannot run, the original fetch still works. Early fetching
   is skipped for a query string, hash, hidden or prerendered page, offline
   browser, data saver or controlling service worker. Unclaimed work expires
   after ten seconds. A late mount can therefore issue another request.
5. Going offline or hiding the page after dispatch preserves the original
   result or error. Page hide (pagehide), freeze, history traversal, hash
   changes and `better-csr:disable` revoke unclaimed work. A later caller
   can fetch again. Claimed requests remain under application control.
   Where available, Navigation API events also trigger route checks.
   Browsers without those events can miss a pushState round trip between
   checks. Dispatch `better-csr:disable` on window before leaving the route
   to explicitly discard outstanding handoffs.

To measure the benefit, compare the same page with `mode: 'off'` and
`mode: 'explicit'` under the same network and cache settings. Check when the
API starts and when users can see the data. An earlier loading screen alone
does not establish that the data arrived sooner.

### Content Security Policy

The standalone Fetch launcher can run under a script hash policy. Generate the SHA-256 hash from the exact inline script text in the final deployed HTML, excluding the script tags. Recalculate it whenever the output changes. Preserve the rules needed by your application modules and API connections. If policy blocks the launcher, the original application calls still run. The repository test in `e2e/parallel.spec.js` checks both paths. Optional rendering scripts and styles need their own policy review.
