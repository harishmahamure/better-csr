import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { renderDocument, criticalSheet } from './document.js'
import { adapterDemand } from './adapters.js'
import { launch } from './runtime.js'
import { criticalFlag, parseSibling, serviceDemand, verifyService, validFetch } from './compiler.js'

const digest = (value) => createHash('sha256').update(value).digest('hex')
const decoder = 'export default response => response.json()'
const asset = 'assets/aq-' + digest(decoder).slice(0, 20) + '.js'

function inspect(ast) {
  const calls = []
  let ambiguous = false
  function visit(node, parent) {
    if (!node || typeof node !== 'object') return
    if (
      node.type === 'Identifier' &&
      (node.name === 'globalThis' || (node.name === 'fetch' && parent?.callee !== node))
    )
      ambiguous = true
    if (node.type === 'CallExpression' && node.callee.name === 'fetch') calls.push(node)
    for (const value of Object.values(node)) visit(value, node)
  }

  visit(ast)
  const first = ast.body[0]
  const declaration = first?.kind === 'const' && first.declarations[0]
  const isolated = !ambiguous && !ast.body.some((n) => n.type === 'ImportDeclaration' || n.source)
  return {
    ambiguous,
    service: !ambiguous && serviceDemand(ast),
    calls: calls.map((call) => {
      const binding = declaration?.init === call && declaration.id.name
      const reason = !isolated
        ? 'unknown-binding-or-import'
        : !binding
          ? 'not-first-demand'
          : !validFetch(call)
            ? 'http-contract'
            : null
      return { call, binding, reason, path: call.arguments[0]?.value }
    }),
  }
}

export default function betterCSR({
  mode = 'analyze',
  approve,
  adapters = {},
  moduleBudget = 12288,
  onReport,
  rendering,
  strict = false,
} = {}) {
  let root, allowed, plan
  return {
    name: 'better-csr',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      root = config.root
      allowed = config.base === '/' && !config.build.ssr && !config.build.lib && !config.build.watch
    },
    buildStart() {
      plan = undefined
    },
    resolveId(id) {
      if (id === '\0better-csr-client') return id
    },
    load(id) {
      if (id === '\0better-csr-client') return plan?.module
    },
    async transform(code, id) {
      const entry = ['main.js', 'main.ts', 'main.tsx'].find((name) => id === resolve(root, name))
      if (!entry || mode === 'off' || (approve && entry !== approve.entry)) return
      let candidates,
        html,
        serviceCode = ''
      try {
        const ast = this.parse(code)
        const { ambiguous, service, calls } = inspect(ast)
        const adapter = !ambiguous && (await adapterDemand(this, ast, id, adapters))
        if (!adapter)
          for (const statement of ast.body) {
            const client = statement.source?.value
            if (client !== 'axios' && client !== '@tanstack/react-query') continue
            const line = code.slice(0, statement.start).split('\n').length
            onReport?.({
              entry,
              line,
              client,
              decision: 'missing-integration',
              strategy: 'native',
            })
            this.info(client + ' integration unavailable, preserving native ownership')
          }
        candidates = adapter ? [adapter] : calls
        html = readFileSync(resolve(root, 'index.html'), 'utf8')
        if (service) {
          const target = await this.resolve(service.file, id)
          let contract
          if (target?.id === resolve(root, service.file) && !target.external) {
            serviceCode = readFileSync(target.id, 'utf8')
            const source = await parseSibling(this, serviceCode, target.id)
            if (verifyService(source, service.name)) {
              const loaded = await this.load({ id: target.id })
              contract = verifyService(this.parse(loaded.code), service.name)
            }
          }
          candidates.unshift({
            ...service,
            ...contract,
            reason: contract ? null : 'unknown-service',
          })
        }
      } catch {
        if (strict && approve && mode === 'explicit') this.error('Cannot analyze approved entry')
        this.warn('Better CSR skipped unsupported entry')
        return
      }
      const supported =
        allowed &&
        html.includes(`<script type="module" src="/${entry}"></script>`) &&
        (html.match(/<script\b/gi) || []).length === 1 &&
        !/<base\b|<!--/i.test(html)
      for (const {
        call,
        binding,
        critical = criticalFlag(call),
        path,
        reason,
        micro,
        module,
        owner,
        requiresMain,
      } of candidates) {
        const route = approve?.route
        const approved =
          typeof binding === 'string' &&
          approve?.entry === entry &&
          typeof route === 'string' &&
          /^\/(?:[\w-]+\/)*[\w-]*$/.test(route) &&
          critical !== false &&
          (approve.binding === undefined ? critical === true : approve.binding === binding) &&
          approve.publicRead === true
        let decision =
          reason ??
          (!supported
            ? 'unsupported-document'
            : mode !== 'explicit'
              ? 'analyze-only'
              : !approved
                ? 'policy-denied'
                : 'selected')
        const line = code.slice(0, call.start).split('\n').length
        let bytes = 0
        if (decision === 'selected') {
          const key =
            '__better_csr_' +
            digest(
              JSON.stringify([
                code,
                html,
                serviceCode,
                route,
                path,
                owner,
                launch.toString(),
                decoder,
              ]),
            )
          const args = [key, route, path].map((v) => JSON.stringify(v)).join(',')
          const loader = module
            ? ',()=>import("/AQ_CLIENT_CHUNK"),true'
            : micro
              ? ',()=>import("/' + asset + '")'
              : ''
          const script = '(' + launch.toString() + ')(' + args + loader + ')'
          bytes = gzipSync(script).length
          if (bytes > 2048) decision = 'budget'
          else {
            plan = { key, script, call, module, owner, requiresMain }
            if (module)
              plan.ref = this.emitFile({
                type: 'chunk',
                id: '\0better-csr-client',
                name: 'aq-client',
                preserveSignature: 'strict',
              })
            if (micro)
              this.emitFile({
                type: 'asset',
                fileName: asset,
                source: decoder,
              })
          }
        }
        const startupCandidate = Boolean(supported && !reason && binding && path)
        onReport?.({
          entry,
          line,
          startupCandidate,
          critical,
          ...(startupCandidate ? { binding, endpoint: path } : {}),
          decision,
          launcherGzip: bytes,
          owner: owner ?? 'fetch',
          strategy: reason ? 'native' : micro || module ? 'microbundle' : 'fetch',
          moduleGzip: micro ? gzipSync(decoder).length : 0,
        })
        const detail = startupCandidate
          ? ' (startup candidate: ' + binding + ' → ' + path + ')'
          : ''
        this.info(entry + ' line ' + line + ' ' + decision + detail)
      }
      if (!plan) {
        if (strict && approve && mode === 'explicit') this.error('Approved entry was not eligible')
        return
      }
      const { key, call } = plan
      const original = code.slice(call.start, call.end)
      return {
        code:
          code.slice(0, call.start) +
          '(globalThis.' +
          key +
          '?.() ?? ' +
          original +
          ')' +
          code.slice(call.end),
        map: null,
      }
    },
    transformIndexHtml(html, ctx) {
      if (mode !== 'explicit' || !allowed || ctx.filename !== resolve(root, 'index.html')) return
      if (rendering) {
        try {
          let result = renderDocument(html, root, rendering)
          if ((result !== html || rendering.mode === 'native') && rendering.inlineStyles === true)
            result = criticalSheet(result, ctx.bundle)
          if (gzipSync(result).length - gzipSync(html).length > 24576) result = html
          onReport?.({
            document: result === html ? 'native' : rendering.mode,
            gzipDelta: gzipSync(result).length - gzipSync(html).length,
          })
          html = result
        } catch {
          if (strict) throw new Error('Public document generation failed')
          onReport?.({ document: 'native', decision: 'render-failed' })
        }
      }
      if (!plan) return html
      if (plan.requiresMain && (html.match(/<main(?:\s|>)/gi) ?? []).length !== 1) return html
      if (plan.ref) {
        const file = Object.values(ctx.bundle).find(
          (item) => item.facadeModuleId === '\0better-csr-client',
        )
        const seen = new Set()
        function size(chunk) {
          if (!chunk || chunk.type !== 'chunk' || chunk.dynamicImports.length) return Infinity
          if (seen.has(chunk.fileName)) return 0
          seen.add(chunk.fileName)
          return (
            gzipSync(chunk.code).length +
            chunk.imports.reduce((sum, name) => sum + size(ctx.bundle[name]), 0)
          )
        }
        const bytes = size(file)
        const valid =
          Number.isSafeInteger(moduleBudget) &&
          bytes <= moduleBudget &&
          /^[a-zA-Z0-9_./-]+$/.test(file?.fileName)
        onReport?.({
          owner: 'axios',
          moduleGzip: bytes,
          decision: valid ? 'emitted' : 'budget',
        })
        if (!valid) {
          if (strict) throw new Error('Axios module unavailable or over budget')
          return html
        }
        plan.script = plan.script.replace('AQ_CLIENT_CHUNK', file.fileName)
      }
      return {
        html,
        tags: [{ tag: 'script', children: plan.script, injectTo: 'head' }],
      }
    },
  }
}
