import { build } from 'vite'
import { gzipSync } from 'node:zlib'
import betterCSR from '../vite.js'

export async function fixture(root, mode) {
  const operations = []
  const { output } = await build({
    root,
    logLevel: 'silent',
    configFile: false,
    build: { write: false },
    plugins: ['traditional', 'entry', 'inline', 'preload'].includes(mode)
      ? [
          {
            name: 'control',
            transform(code, id) {
              if (mode === 'entry' && root === 'services' && id.endsWith('/main.js'))
                return code.replace(
                  /^import .*\nconst catalog = read\(\)/,
                  "const catalog=fetch('/api/catalog.json',{credentials:'omit',redirect:'error'}).then(r=>r.json())",
                )
              if (!id.endsWith(root === 'example' ? '/main.js' : '/catalog.js')) return
              if (mode === 'entry') return code.replace('critical: true,', '')
              if (mode === 'inline')
                return code.replace(
                  /fetch\('\/api\/catalog.json',[^}]+}\)/,
                  'globalThis.catalogRequest',
                )
            },
            transformIndexHtml(html) {
              const tag =
                mode === 'inline'
                  ? `<script>globalThis.catalogRequest=fetch('/api/catalog.json',{credentials:'omit',redirect:'error'});globalThis.catalogRequest.catch(()=>{})</script>`
                  : mode === 'preload'
                    ? '<link rel="preload" as="fetch" crossorigin="anonymous" href="/api/catalog.json">'
                    : ''
              return html.replace('<head>', '<head>' + tag)
            },
          },
        ]
      : [
          betterCSR({
            mode,
            strict: true,
            onReport: (row) => operations.push(row),
            approve: { entry: 'main.js', route: '/', publicRead: true },
          }),
        ],
  })
  const files = new Map(output.map((file) => ['/' + file.fileName, file.code ?? file.source]))
  const bytes = [...files.values()].reduce((size, source) => size + gzipSync(source).length, 0)
  return { files, report: { root, mode, gzip: bytes, operations } }
}
