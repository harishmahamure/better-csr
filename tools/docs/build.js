import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { marked } from 'marked'
import hljs from 'highlight.js'

const out = 'artifacts/pages'
mkdirSync(out, { recursive: true })
const read = (file) => readFileSync(file, 'utf8')
const save = (name, text) => writeFileSync(out + '/' + name, text)
const base = 'better-csr-slow-4g'
const report = JSON.parse(read('demo/' + base + '.json'))
const [plain, early] = report.medians
const delta = plain.data - early.data
const difference =
  Math.abs(delta).toLocaleString('en-US') + ' ms ' + (delta >= 0 ? 'earlier' : 'later')
for (const file of [base + '.mp4', base + '.json', 'welcome.png'])
  copyFileSync('demo/' + file, out + '/' + file)
for (const file of ['site.css', 'site.js']) copyFileSync('tools/docs/' + file, out + '/' + file)
save('.nojekyll', '')
const links = []
const renderer = new marked.Renderer()
renderer.heading = function ({ tokens, depth, text }) {
  const title = text.replaceAll('`', '')
  const id = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  if (depth <= 3) links.push({ depth, title, id })
  return `<h${depth} id="${id}"><a href="#${id}">${this.parser.parseInline(tokens)}</a></h${depth}>`
}
renderer.code = ({ text, lang }) => {
  const language = hljs.getLanguage(lang || '') ? lang : 'plaintext'
  return `<div class="sample"><div class="cap">${lang || 'Output'}<button type="button">Copy</button></div><pre><code>${hljs.highlight(text, { language }).value}</code></pre></div>`
}
const guide = read('README.md')
  .split('## Quick start')[1]
  .replaceAll('(react-example/typescript/)', '(#typed-directory)')
  .replaceAll('(react-example/main.js)', '(#directory-source)')
const source = (file, lang) =>
  '#### ' + file + '\n\n```' + lang + '\n' + read('react-example/' + file) + '\n```\n\n'
const docs = marked.parse(
  '## Quick start' +
    guide +
    '\n\n## Directory source\n\n' +
    'The benchmark uses the same People screen in both builds. With Better CSR the HTML includes the welcome screen. The baseline removes that element at build time and React creates the screen after mounting. Both builds remove it when the directory or an error appears.\n\n' +
    ['index.html', 'main.js', 'vite.config.js', 'critical.css']
      .map((file) => source(file, file.split('.').pop()))
      .join('') +
    '### Typed directory\n\nThis standalone React example uses the same user data. Serve an array of objects with numeric `id` and string `name` at `/api/users.json`. The repository example uses `../public` for its fixtures and shares `../critical.css` with the JavaScript version. Use the default public directory in your own Vite project.\n\n' +
    ['typescript/index.html', 'typescript/main.tsx', 'typescript/vite.config.ts']
      .map((file) => source(file, file.split('.').pop()))
      .join(''),
  { renderer },
)
const rows = [
  ['fcp', 'First contentful paint'],
  ['request', 'API request starts'],
  ['commit', 'React mounts'],
  ['duration', 'API duration'],
  ['data', 'Users in the DOM'],
]
  .map(
    ([key, label]) =>
      `<tr><td>${label}</td><td>${plain[key].toLocaleString('en-US')} ms</td><td>${early[key].toLocaleString('en-US')} ms</td></tr>`,
  )
  .join('')
const repo = 'https://github.com/harishmahamure/better-csr'
save(
  'index.html',
  `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Better CSR • React and Vite documentation</title>
<meta name="description" content="Start a public request during HTML parsing. Learn the Vite plugin API, explore typed examples and watch the React benchmark.">
<link rel="stylesheet" href="site.css"><script defer src="site.js"></script></head>
<body id="top"><header><a class="brand" href="#top"><i aria-hidden="true">↗</i>Better CSR</a>
<a class="wide" href="#benchmark">Benchmark</a><a href="${repo}">GitHub ↗</a>
<button id="menu" aria-controls="topics" aria-expanded="false">Menu</button></header>
<div class="layout"><nav id="topics" aria-label="Documentation">
<input type="search" aria-label="Filter topics" placeholder="Filter topics…">
<a class="level2" href="#top">Overview</a><a class="level3" href="#benchmark">Slow 4G benchmark</a>
${links.map(({ id, title, depth }) => `<a class="level${depth}" href="#${id}">${title}</a>`).join('')}
</nav>
<main><div class="intro"><div class="tag">VITE PLUGIN &nbsp; / &nbsp; REACT 19 &nbsp; / &nbsp; PREVIEW</div>
<h1>Fetch while React downloads.</h1>
<p>Mark one public request with <code>critical: true</code>. Better CSR starts it during HTML parsing and lets your app reuse the response when it mounts.</p>
<div class="actions"><a href="#quick-start-with-react">Quick start →</a><a href="#typescript-examples">TypeScript examples</a></div></div>
<h2 id="benchmark">Slow 4G benchmark</h2>
<p>The directory appeared in the DOM <b>${difference}</b> with Better CSR across five paired runs. Both pages fetched ten users from DummyJSON with one GET each.</p>
<video controls playsinline preload="none" poster="welcome.png" aria-label="Side-by-side recording of React and Better CSR with a custom People welcome screen" src="${base}.mp4"></video>
<div class="files"><a href="${base}.mp4" download>Download MP4 ↓</a><a href="${base}.json">Raw timings ↗</a></div>
<table><thead><tr><th>Median</th><th>React</th><th>Better CSR</th></tr></thead><tbody>${rows}</tbody></table>
<details><summary>How the comparison works</summary><p>Both production builds run side by side in Chromium ${report.browser}, with caching disabled. Simulated Slow 4G uses 1.6 Mbps down, 750 kbps up and 150 ms latency. A local proxy waits for both the live DummyJSON response and a 1,000 ms timer. No delay is added to JavaScript.</p><p>Plain React renders the People welcome screen and starts the request after mounting. Better CSR delivers that screen and its styles in the HTML and starts the same request earlier. This measures their combined effect. First paint can be the welcome screen. A DOM insertion can precede visible pixels. Results depend on the network, bundle and server.</p></details>
<p class="notice"><b>Preview documentation.</b> These examples cover the current development build. The scoped npm package was unavailable at the last registry check. The registry install command applies once published.</p>
${docs}
<footer>Better CSR · MIT · <a href="#top">Back to top ↑</a></footer></main></div></body></html>`,
)
