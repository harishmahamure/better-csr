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
    plugins:
      mode === 'off'
        ? []
        : [
            betterCSR({
              mode,
              strict: true,
              onReport: (row) => operations.push(row),
              approve: { entry: 'main.js', route: '/', binding: 'catalog', publicRead: true },
            }),
          ],
  })
  const files = new Map(output.map((file) => ['/' + file.fileName, file.code ?? file.source]))
  const bytes = [...files.values()].reduce((size, source) => size + gzipSync(source).length, 0)
  return { files, report: { root, mode, gzip: bytes, operations } }
}
