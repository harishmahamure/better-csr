# @harishmahamure/better-csr

A Vite plugin that starts an approved public JSON request while the browser
parses HTML. React can reuse the response when its mount effect runs. An
optional HTML loading screen gives visitors feedback while JavaScript loads.

**Preview · MIT** · For root-hosted production builds. The example uses
React 19.3.0 and Vite 8.4.0. No request-time rendering server is required.

[Watch the Slow 4G comparison](demo/better-csr-slow-4g.mp4) ·
[React example](react-example/) · [Measurements](demo/better-csr-slow-4g.json)

## Why it helps

A directory that fetches in `useEffect` waits for the app bundle to download,
execute and mount before it requests users. When the URL is already known
and the data is public, the browser can do both jobs at once.

| Stage           | React example              | With better-csr                                        |
| --------------- | -------------------------- | ------------------------------------------------------ |
| HTML parsing    | Empty mount point          | HTML loader and a small script that starts the request |
| Bundle download | Data request still waiting | Data request in progress                               |
| React mount     | Effect starts fetching     | Effect claims the pending or completed request once    |
| Data or error   | React renders the outcome  | React renders the outcome and dismisses the loader     |

The benefit depends on how much work can overlap. A small cached bundle
leaves little time to save. The API itself still takes the same work.

## Run the live React example

From a checkout with Node 26 and npm, run

```sh
npm ci
npm ci --prefix react-example
npm run demo
```

Open the local URL printed by Vite. The [React directory](react-example/README.md)
shows ten names, cities and email links from [DummyJSON](https://dummyjson.com/users?limit=10).
Its local preview server forwards only the fixed public request. The page
makes one same-origin GET to `/api/users.json`. No API key is required.

| Command from the repository root | Data         | Startup                                        |
| -------------------------------- | ------------ | ---------------------------------------------- |
| `npm run demo`                   | Live         | Better CSR                                     |
| `npm run demo:baseline`          | Live         | React only                                     |
| `npm run demo:react`             | Local sample | Better CSR                                     |
| `npm run build:react`            | Local sample | Writes a static build to `react-example/dist/` |

Stop one preview before starting the next. In the Network panel, disable
caching and reload. Compare the start of `users.json` with the application
bundle. In the enabled build the loader is already in the HTML. The React
effect adopts the request instead of fetching the same data again.

## Try the npm starter

The preview tarball includes the React app, styles, sample data, live
preview middleware and its own README. To try it before npm publication,
run these commands from the checkout after the install steps above.

```sh
npm run deploy
PACKAGE="$PWD/artifacts/$(node -p "require('./artifacts/package-report.json').filename")"
cd "$(mktemp -d)"
npm init -y
npm install -D "$PACKAGE"
npx --no-install better-csr-example --react directory
cd directory
npm install -D "$PACKAGE"
npm run live
```

After a stable release is published, create a React project directly from npm

```sh
npx --package=@harishmahamure/better-csr@latest better-csr-example --react directory
cd directory
npm install
npm run live
```

For a vanilla Fetch example, omit `--react` in a project with Vite and
`@harishmahamure/better-csr` installed. The generator refuses to overwrite existing folders.

## Integrate the plugin

Install the tested tarball as a development dependency, or use
`npm install -D @harishmahamure/better-csr` after stable publication.
Use `@harishmahamure/better-csr@next` for a published preview. Use React and React DOM
19.3.0 for this preview's effect adapter. Start with `mode: 'analyze'` to
inspect the build report. After reviewing the read, enable `explicit`.

### vite.config.js

```js
import betterCSR from '@harishmahamure/better-csr/vite'

export default {
  plugins: [
    betterCSR({
      mode: 'explicit',
      adapters: { react: true },
      approve: { entry: 'main.js', route: '/', binding: 'catalog', publicRead: true },
      rendering: { mode: 'loader', inlineStyles: true },
      onReport: (report) => console.log(report),
    }),
  ],
}
```

### index.html

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>People</title>
  </head>
  <body>
    <div id="root"></div>
    <main></main>
    <script type="module" src="/main.js"></script>
  </body>
</html>
```

### main.js

Use [the sample file](react-example/public/api/users.json) at
`public/api/users.json` or supply the same array from a public endpoint.
This minimal version lists names. The [full component](react-example/main.js)
also renders contact cards and a baseline loading screen.

```js
import { createElement, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

function Directory() {
  const [names, setNames] = useState(null)
  useEffect(() => {
    const catalog = fetch('/api/users.json', { credentials: 'omit', redirect: 'error' })
    catalog
      .then((response) => {
        if (!response.ok) throw new Error('Request failed')
        return response.json()
      })
      .then((users) => setNames(users.map((user) => user.name).join(', ')))
      .catch(() => setNames('Unable to load users'))
  }, [])

  return names === null
    ? null
    : createElement(
        'p',
        {
          ref: (node) => {
            if (node) window.dispatchEvent(new Event('aq:commit'))
          },
        },
        names,
      )
}

createRoot(document.querySelector('main')).render(createElement(Directory))
```

Build with `npx vite build` and run `npx vite preview`. The plugin runs at
build time. The `catalog` binding identifies the approved request. The
empty div marks the independent loader's position. React owns `main` and
dismisses the loader when it commits either data or an error. Omit
`rendering` if the page already has a loading screen.

### Scope and limits

- Approve only small, public, same-origin JSON reads. Never start a login,
  authenticated read, write, or request that depends on user consent this way.
  Review the endpoint again when the binding changes.
- The preview recognizes one static startup read per document. It accepts
  narrow patterns for native Fetch, local services and opt-in React, Axios
  and TanStack Query adapters. The optional clients are pinned to Axios 1.18.1 and TanStack React Query 5.90.12.
  Arbitrary hooks, JSX entries and route graphs are outside this preview.
- The original call runs if the launcher cannot provide the request.
  Unclaimed work expires after ten seconds. A claimed promise carries its
  original success or failure. Refreshes issue fresh requests.
- Rendering is independent of fetching. Options include native HTML, a
  loader, fixed skeletons, and a build-time public shell or static view.
  The last two require matching React 19.3.1 packages. `inlineStyles` can
  inline one eligible stylesheet up to 5 KiB gzip in full. Keep your CSP intact.

## Slow 4G benchmark

Five paired Chrome navigations used the same production React example,
cache disabled, 1.6 Mbps download, 750 kbps upload and 150 ms latency.
The recorder uses the same live DummyJSON endpoint as the example.
Its proxy starts a 1,000 ms timer alongside the upstream request and
responds when both finish.

| Median from navigation |    React | With better-csr |
| ---------------------- | -------: | --------------: |
| First contentful paint | 1,040 ms |          208 ms |
| API request starts     | 1,027 ms |          194 ms |
| React mounts           | 1,026 ms |        1,034 ms |
| Users in the DOM       | 2,036 ms |        1,200 ms |

The user list entered the DOM **836 ms earlier** in this comparison.
The first paint includes loading feedback. DOM insertion can precede visible
content. These measurements combine early fetching, loader delivery and CSS
inlining on a simulated network. Results will vary across applications.

To reproduce the recording, install FFmpeg with libx264, run
`npx playwright install chromium`, then `npm run record`. The recorder
writes one MP4 and its measurements under `artifacts/`.

## Formatting and linting

Run these commands from the repository root after `npm ci`.

| Command                | Action                                                           |
| ---------------------- | ---------------------------------------------------------------- |
| `npm run format`       | Format supported files with Prettier                             |
| `npm run format:check` | Report formatting differences without writing files              |
| `npm run lint`         | Check JavaScript, TypeScript, HTML, CSS, JSON, Markdown and YAML |
| `npm run lint:fix`     | Apply automatic ESLint fixes                                     |
| `npm run check`        | Check formatting and linting without editing files               |

CI runs `npm run check`. Dependencies, build outputs, reports, lockfiles and videos are excluded.

## Release

The npm package is `@harishmahamure/better-csr`. The GitHub destination is
[harishmahamrue/better-csr](https://github.com/harishmahamrue/better-csr).

Run `npm run release:patch -- --dry-run` to verify the next patch without
changing Git or publishing. The real release commands bump the version,
push main and its new version tag, and publish the tested public tarball.

| Command                    | Action                                           |
| -------------------------- | ------------------------------------------------ |
| `npm run release:patch`    | Publish a patch                                  |
| `npm run release:minor`    | Publish a minor release                          |
| `npm run release:major`    | Publish a major release                          |
| `npm run publish:npm`      | Publish the current version without changing Git |
| `npm run deploy`           | Build and verify the current tarball locally     |
| `npm run deploy -- --push` | Push the current main commit without publishing  |

See [release instructions](RELEASE.md) for authentication, preview tags and recovery.

[MIT license](LICENSE)
