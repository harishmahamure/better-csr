import { build } from 'vite'
import assert from 'node:assert/strict'
import { renderDocument } from '../document.js'
import { resolve } from 'node:path'

process.env.AQ_MODE = 'explicit'
for (const mode of ['static', 'shell', 'loader', 'skeleton']) {
  process.env.AQ_RENDER = mode
  const { output } = await build({
    root: 'rendering',
    build: { write: false },
    logLevel: 'silent',
  })
  const html = output.find((file) => file.fileName === 'index.html').source
  if (['loader', 'skeleton'].includes(mode)) assert.match(html, /role="status"/)
  else {
    assert.ok(html.includes('data-aq-render="' + mode + '"'))
    assert.match(html, /<h1>Community library<\/h1>/)
    assert.equal(html.includes('aria-busy="true"'), mode === 'shell')
  }
  assert.match(html, /data-aq-critical/)
  if (mode === 'skeleton') assert.match(html, /aria-hidden="true"/)
  console.log(mode, 'HTML verified')
}
const template = '<head></head><div id="root"></div>'
const config = {
  mode: 'static',
  public: true,
  title: '</script><script>alert(1)</script>',
  summary: '$&',
}
const root = resolve('rendering')
assert.ok(!renderDocument(template, root, config).includes('<script>'))
assert.equal(renderDocument(template, root, { ...config, public: false }), template)
