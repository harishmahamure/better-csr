# Better CSR API guide

`@harishmahamure/better-csr/vite` starts one marked public GET while the
browser parses HTML. Your app receives the same promise when it calls
`fetch`. You still own response parsing, rendering and error handling.

## Quick start with React

### 1. Install in your Vite app

```sh
npm install -D @harishmahamure/better-csr
```

Use an ESM Vite client build served from `/`. The effect adapter requires
React and React DOM **19.3.0**. This example uses Vite 8.4.0 and JavaScript.
Only the root `main.js` entry is supported. JSX and TSX entries are unsupported.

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

Keep the single module tag exactly as shown. React mounts in `main`.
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
| `approve`      | unset       | Approve one page and public read for early loading.                                                         |
| `adapters`     | `{}`        | Enable `react`, `axios` or `query` individually with `true`. Native Fetch needs no adapter.                 |
| `strict`       | `false`     | Fail an explicit build if the analyzed entry cannot satisfy the approval. Also fail on Axios budget errors. |
| `moduleBudget` | `12288`     | Maximum gzip bytes for the Axios client chunk and its static imports.                                       |
| `rendering`    | unset       | Configure HTML output separately from request selection.                                                    |
| `onReport`     | unset       | Receive build decisions one row at a time.                                                                  |

### What does `explicit` mean?

`explicit` tells Better CSR to start **only the request you approve** during
HTML parsing. In the example above, these fields identify the request.

| Option       | What to enter                                                                        |
| ------------ | ------------------------------------------------------------------------------------ |
| `entry`      | `main.js`, the supported entry file                                                  |
| `route`      | The page that needs the data, here `/`. A query string or hash skips early fetching. |
| `publicRead` | Set to `true` only if anonymous visitors can safely request this data.               |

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

## Request formats

Use a literal same-origin path matching `/api/<name>.json`. Names can contain
letters, digits, underscores and hyphens. Keep options inline. Extra headers,
signals, dynamic URLs and spread options prevent a match.

### Vanilla Fetch

Omit `adapters` and put the request first in `main.js`, before any other statement.
Use the same plugin approval as the React example.

```js
const catalog = fetch('/api/catalog.json', {
  critical: true,
  credentials: 'omit',
  redirect: 'error',
})
```

### Local service

In `main.js`, import one named function from a sibling file and call it immediately.

```js
import { getCatalog as read } from './catalog.js'
const catalog = read()
```

Put the marker on the fetch inside `catalog.js`.

```js
export function getCatalog() {
  return fetch('/api/catalog.json', {
    critical: true,
    credentials: 'omit',
    redirect: 'error',
  }).then((r) => r.json())
}
```

### Axios

Enable `adapters: { axios: true }` with Axios 1.18.1. Keep these options on the direct GET.

```js
import axios from 'axios'
const catalog = axios.get('/api/catalog.json', {
  critical: true,
  adapter: 'fetch',
  withCredentials: false,
  withXSRFToken: false,
  fetchOptions: { redirect: 'error' },
})
```

### TanStack Query

Enable `adapters: { query: true }` with `@tanstack/react-query` 5.90.12.
Mark the fetch inside `queryFn`. Query keeps control of caching.

```js
import { QueryClient } from '@tanstack/react-query'
const client = new QueryClient()
const catalog = client.fetchQuery({
  queryKey: ['catalog'],
  queryFn: () =>
    fetch('/api/catalog.json', { critical: true, credentials: 'omit', redirect: 'error' }).then(
      (r) => r.json(),
    ),
})
```

For the supported React `useQuery` pattern, enable both
`adapters: { react: true, query: true }`. See the [hook example](clients/hook/main.js).

## rendering options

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

## Customize the loading screen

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
See the [React example](react-example/main.js) for the ref in context.

### Use your own text and HTML

For a branded message, omit the `rendering` option and keep `mode: 'explicit'`.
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

| Where the request lives                                     | What Better CSR can recognize                                                                                                                                                |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vanilla `main.js`                                           | A direct `const catalog = fetch(...)` as the first statement, without imports or an ambiguous fetch binding. Later calls stay in the app.                                    |
| React `main.js`                                             | With `adapters.react`, the first fetch in a supported component's mount effect.                                                                                              |
| Local service                                               | A single named import from a sibling JS file, called immediately with no arguments. The exported function must simply return the supported fetch or its JSON decoding chain. |
| Axios or TanStack Query                                     | Specific patterns require the corresponding opt-in adapter. Enabling React alone does not enable these clients.                                                              |
| Other pages, lazy routes, child components and custom hooks | No recursive route or component scan. A request inside an imported `ProductsPage.jsx` is outside the current analysis.                                                       |
| Multiple APIs on one page                                   | At most one approved request starts early. The plugin does not rank APIs by latency or select the next call if the first is unsupported.                                     |

Setting `route: '/products'` limits early fetching to a direct load of
`/products`. It does not tell Vite to discover a products page. Navigating
there with a client-side router does not run the HTML launcher again.

### Why was my request skipped?

Use `onReport: (row) => console.log(row)` to see all decisions. Reports
describe recognized call sites, so an empty report does not mean your app
has no API calls. `startupCandidate` describes the source pattern and page
eligibility. Only `decision: 'selected'` means the build chose the request.

| Decision                                         | What to check                                                                                                                                                                       |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `analyze-only`                                   | Review the candidate and switch to explicit mode if appropriate.                                                                                                                    |
| `policy-denied`                                  | Check the critical marker, entry, route and public-read flag.                                                                                                                       |
| `http-contract`                                  | Use a literal path like `/api/products.json` with `critical: true`, `credentials: 'omit'` and `redirect: 'error'`. Dynamic URLs, nested paths and query parameters are unsupported. |
| `not-first-demand`                               | A later or event-driven fetch stays in the application.                                                                                                                             |
| `unknown-binding-or-import` or `unknown-service` | The plugin could not verify the imports, fetch binding or service implementation.                                                                                                   |
| `missing-integration`                            | Check the client adapter, package version and call pattern.                                                                                                                         |
| `unsupported-document`                           | Use a root-hosted client build and a single exact `<script type="module" src="/main.js"></script>` in `index.html`, without comments or a base tag.                                 |
| `budget`                                         | The generated launcher exceeded its size limit.                                                                                                                                     |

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

To measure the benefit, compare the same page with `mode: 'off'` and
`mode: 'explicit'` under the same network and cache settings. Check when the
API starts and when users can see the data. An earlier loading screen alone
does not establish that the data arrived sooner.
