import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { publicView } from './public-view.js'

const mount = '<div id="root"></div>'
const loader =
  '<aside id="aq-loader"><span role="status">Getting your app ready…</span> <a href="./" hidden>Try again</a><noscript>JavaScript is required to open this page.</noscript></aside>'

function watch() {
  const node = document.getElementById('aq-loader')
  const status = node.querySelector('span')
  const retry = node.querySelector('a')
  retry.href = location.href
  function failed(event) {
    if (!event.target?.matches?.('script[type="module"][src]')) return
    clearTimeout(slow)
    status.textContent = 'The application could not start.'
    retry.hidden = false
  }
  addEventListener('error', failed, true)
  const slow = setTimeout(() => {
    status.textContent = navigator.onLine === false ? 'You appear to be offline.' : 'Still loading…'
  }, 8000)
  const recovery = setTimeout(() => {
    node.querySelector('a').hidden = false
  }, 20000)
  addEventListener(
    'aq:commit',
    () => {
      clearTimeout(slow)
      clearTimeout(recovery)
      removeEventListener('error', failed, true)
      node.remove()
    },
    { once: true },
  )
}

export function renderDocument(html, root, config) {
  if (html.split(mount).length !== 2 || !html.includes('</head>')) return html
  const { mode, title, summary } = config
  if (mode === 'loader' || mode === 'skeleton') {
    const frame =
      mode === 'skeleton'
        ? loader.replace('</aside>', '<div aria-hidden="true"><i></i><i></i><i></i></div></aside>')
        : loader
    const extra = frame + '<script>(' + watch.toString() + ')()</script>'
    return gzipSync(extra).length <= 1024 ? html.replace(mount, extra + mount) : html
  }
  if (
    !['static', 'shell'].includes(mode) ||
    config.public !== true ||
    ![title, summary].every((s) => typeof s === 'string' && s.length <= 512)
  )
    return html
  const require = createRequire(resolve(root, 'package.json'))
  const react = require('react')
  const server = require('react-dom/server')
  if (react.version !== '19.3.1' || server.version !== react.version) return html
  const tree = publicView(react.createElement, {
    title,
    summary,
    shell: mode === 'shell',
  })
  const content = server.renderToString(tree)
  if (gzipSync(content).length > 24576) return html
  return html.replace(
    mount,
    () => '<div id="root" data-aq-render="' + mode + '">' + content + '</div>',
  )
}

// Keep a single reviewed production sheet at its original cascade position.
// Anything with references, escaped syntax or custom link attributes stays external.
export function criticalSheet(html, bundle) {
  const links = [
    ...html.matchAll(/<link rel="stylesheet" crossorigin href="\/(assets\/[\w-]+\.css)">/g),
  ]
  if (links.length !== 1 || (html.match(/rel="stylesheet"/gi) ?? []).length !== 1) return html
  const [tag, path] = links[0]
  const css = bundle?.[path]?.source
  if (
    typeof css !== 'string' ||
    gzipSync(css).length > 5120 ||
    /[<\\'"]|\/\*|url\s*\(|image-set\s*\(|@(?!media\b)/i.test(css)
  )
    return html
  return html.replace(tag, () => '<style data-aq-critical>' + css + '</style>')
}
