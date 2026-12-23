import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { renderDocument, criticalSheet } from './document.js'
import { adapterDemand } from './adapters.js'
import { launch } from './runtime.js'
import {
  criticalFlag,
  resolveService,
  serviceDemand,
  startupPrefix,
  publicPath,
  endpointTemplate,
} from './compiler.js'

const digest = (value) => createHash('sha256').update(value).digest('hex')
const decoder = 'export default response => response.json()'
const asset = 'assets/aq-' + digest(decoder).slice(0, 20) + '.js'

// Recheck generated HTML too. A subsequent hook can make a module inert or
// add a fetch hint whose credentials and reuse semantics we cannot establish.
function scriptCount(html) {
  return (html.match(/<script\b/gi) || []).length
}

function ambiguousDocument(html) {
  return (
    /<(?:base|template|textarea|xmp|plaintext)\b|<!--/i.test(html) ||
    /<(?:title|style|iframe|noscript|noembed|noframes)\b[^>]*>[^<]*<script\b/i.test(html) ||
    /<link\b[^>]*\sas\s*=\s*["']?(?:fetch\b|[^\s>]*&)/i.test(html)
  )
}

// Deliberately accept just two quoted attributes on one module script.
function entryDocument(html, entry) {
  if (ambiguousDocument(html) || /<noscript\b/i.test(html) || scriptCount(html) !== 1) return false
  const tag = html.match(/<script\s+([^<>]+)>\s*<\/script\s*>/)
  if (!tag) return false
  const fields = tag[1]
    .trim()
    .replace(/\s*=\s*/g, '=')
    .split(/\s+/)
  return (
    fields.length === 2 &&
    ['type=module', 'src=/' + entry].every((expected) =>
      fields.some(
        (field) => /^\w+=(["'])[^"'<>]+\1$/.test(field) && field.replace(/["']/g, '') === expected,
      ),
    )
  )
}

function inspect(ast, multiple, endpoints, index) {
  const calls = []
  let ambiguous = false
  function visit(node, parent) {
    if (!node || typeof node !== 'object') return
    if (
      node.type === 'Identifier' &&
      (node.name === 'globalThis' ||
        (index && node.name === 'location' && parent?.object !== node) ||
        (node.name === 'fetch' && parent?.callee !== node))
    )
      ambiguous = true
    if (node.type === 'CallExpression' && node.callee.name === 'fetch') calls.push(node)
    for (const value of Object.values(node)) visit(value, node)
  }

  visit(ast)
  const prefix = startupPrefix(ast, multiple, endpoints, index)
  const isolated = !ambiguous && !ast.body.some((n) => n.type === 'ImportDeclaration' || n.source)
  return {
    ambiguous,
    service: !ambiguous && serviceDemand(ast),
    calls: calls.map((call) => {
      const { binding, valid, path, critical } = prefix.get(call) ?? {}
      const reason = !isolated
        ? 'unknown-binding-or-import'
        : !binding
          ? 'not-first-demand'
          : !valid
            ? 'http-contract'
            : null
      return { call, binding, reason, path, critical }
    }),
  }
}

function hasMount(html, mount) {
  if (mount.main) return (html.match(/<main(?:\s|>)/gi) ?? []).length === 1
  // Restrict ID mounts to a single literal container in the document body.
  const ids = [...html.matchAll(/\sid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)]
  if (ids.filter((match) => match.slice(1).includes(mount.id)).length !== 1) return false
  return new RegExp('<(?:div|main|section)\\s+id=["\']' + mount.id + '["\']\\s*>', 'i').test(html)
}

function ownsHandoff(plan, chunk, html, base) {
  return !(
    ambiguousDocument(html) ||
    !chunk ||
    !plan.keys.every((key) => chunk.code.includes(key)) ||
    !html
      .match(/<script\s+[^>]*>/g)
      ?.some(
        (tag) =>
          tag.includes(' type="module"') && tag.includes(' src="' + base + chunk.fileName + '"'),
      ) ||
    (plan.mount && !hasMount(html, plan.mount))
  )
}

function validRoute(route) {
  return /^\/(?:[\w-]+\/)*(?:[\w-]+(?:\.html)?)?$/.test(route) || /^\/(?:[\w-]+\/)+:id$/.test(route)
}

function validateLimit(maxConcurrent) {
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 8)
    throw new RangeError('requests.maxConcurrent must be an integer from 1 to 8')
}

export default function betterCSR({
  mode = 'analyze',
  enabled = true,
  requests = {},
  approve,
  pages,
  adapters = {},
  moduleBudget = 12288,
  onReport,
  onManifest,
  rendering,
  strict = false,
} = {}) {
  if (!['analyze', 'explicit', 'off'].includes(mode) || typeof enabled !== 'boolean')
    throw new TypeError('Better CSR requires a valid mode and boolean enabled')
  if (!enabled) mode = 'off'
  if (!requests || typeof requests !== 'object' || Array.isArray(requests))
    throw new TypeError('requests must be an object')
  const { maxConcurrent = 1 } = requests
  validateLimit(maxConcurrent)
  if (pages !== undefined && (!Array.isArray(pages) || approve !== undefined))
    throw new TypeError('Use either approve or a pages array')
  const defaults = ['js', 'jsx', 'ts', 'tsx'].flatMap((ext) => ['main.' + ext, 'index.' + ext])
  const rules = pages ?? (approve ? [approve] : defaults.map((entry) => ({ entry })))
  const inputs = new Map()
  const documents = new Set()
  const routes = new Set()
  for (const rule of rules) {
    if (rule?.endpoints !== undefined && !Array.isArray(rule.endpoints))
      throw new TypeError('approve.endpoints must be an array')
    const endpoints = rule?.endpoints && Array.from(rule.endpoints)
    const dynamic = typeof rule?.route === 'string' && rule.route.endsWith('/:id')
    if (
      dynamic &&
      (!validRoute(rule.route) || !endpoints?.length || !endpoints.every(endpointTemplate))
    )
      throw new TypeError('Dynamic routes require explicit /api/name/:id endpoints')
    if (!dynamic && endpoints && !endpoints.every(publicPath))
      throw new TypeError(
        'approve.endpoints must contain literal /api/name or /api/name.json paths',
      )
    const entry = rule?.entry
    const document = pages ? rule?.html : 'index.html'
    if (typeof entry !== 'string' || !/^(?:[\w-]+\/)*[\w-]+\.[jt]sx?$/.test(entry))
      throw new TypeError('Expected a project-relative JS, JSX, TS or TSX entry')
    if (typeof document !== 'string' || !/^(?:[\w-]+\/)*[\w-]+\.html$/.test(document))
      throw new TypeError('Expected a project-relative HTML file')
    if (pages && (inputs.has(entry) || documents.has(document) || routes.has(rule.route)))
      throw new TypeError('Each page needs a unique entry, HTML file and route')
    if (pages && (typeof rule.route !== 'string' || !validRoute(rule.route)))
      throw new TypeError('Expected an exact page pathname')
    const limit = pages ? (rule.maxConcurrent ?? maxConcurrent) : maxConcurrent
    validateLimit(limit)
    inputs.set(entry, {
      entry,
      index: dynamic ? rule.route.split('/').length - 1 : undefined,
      document,
      approve: pages || approve ? { ...rule } : undefined,
      endpoints,
      maxConcurrent: limit,
    })
    routes.add(rule.route)
    documents.add(document)
  }
  if (pages)
    for (const route of routes) {
      if (/\/\d{1,16}$/.test(route) && routes.has(route.replace(/\d+$/, ':id')))
        throw new TypeError('Overlapping numeric and dynamic page routes')
    }
  let root, allowed, maps, base, production
  const entries = new Map()
  const plans = new Map()
  const clients = new Map()
  const required = strict && (approve || pages) && mode === 'explicit'
  return {
    name: 'better-csr',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      root = config.root
      entries.clear()
      for (const rule of inputs.values()) entries.set(resolve(root, rule.entry), rule)
      production =
        config.isProduction &&
        (config.define?.['process.env.NODE_ENV'] === undefined ||
          config.define['process.env.NODE_ENV'] === '"production"')
      maps = config.build.sourcemap
      base = config.base
      allowed =
        /^\/(?:[\w-]+\/)*$/.test(base) &&
        !config.build.ssr &&
        !config.build.lib &&
        !config.build.watch
    },
    buildStart() {
      plans.clear()
      clients.clear()
    },
    resolveId(id) {
      if (clients.has(id)) return id
    },
    load(id) {
      return clients.get(id)
    },
    async transform(code, id) {
      const rule = entries.get(id)
      if (!rule || mode === 'off') return
      const { entry, document, approve, endpoints, maxConcurrent } = rule
      const filename = resolve(root, document)
      let plan
      let candidates,
        html,
        serviceCode = ''
      try {
        const ast = this.parse(code)
        const { ambiguous, service, calls } = inspect(
          ast,
          maxConcurrent > 1 && approve?.binding === undefined,
          endpoints,
          rule.index,
        )
        const adapter = !rule.index && !ambiguous && (await adapterDemand(this, ast, id, adapters))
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
        html = readFileSync(filename, 'utf8')
        if (service && !rule.index) {
          const resolved = await resolveService(this, root, id, service, entries)
          const contract = resolved?.contract
          serviceCode = resolved?.code ?? ''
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
        (base === '/' || (typeof approve?.route === 'string' && approve.route.startsWith(base))) &&
        entryDocument(html, entry)
      const selected = []
      let line = 1,
        offset = 0
      for (const {
        call,
        binding,
        critical = criticalFlag(call),
        path,
        reason,
        micro,
        module,
        owner,
        mount,
      } of candidates) {
        const route = approve?.route
        const approved =
          typeof binding === 'string' &&
          approve?.entry === entry &&
          typeof route === 'string' &&
          validRoute(route) &&
          critical !== false &&
          (approve.binding === undefined ? critical === true : approve.binding === binding) &&
          (!endpoints || endpoints.includes(path)) &&
          approve.publicRead === true
        let decision =
          reason ??
          (!supported || (mount && !production) || (base !== '/' && (micro || module))
            ? 'unsupported-document'
            : mode !== 'explicit'
              ? 'analyze-only'
              : !approved
                ? 'policy-denied'
                : 'selected')
        // Calls are visited in source order. Scan each line break once.
        while (offset < call.start) if (code[offset++] === '\n') line++
        let bytes = 0
        if (decision === 'selected' && selected.length >= maxConcurrent) decision = 'request-limit'
        if (decision === 'selected') {
          const key =
            '__better_csr_' +
            digest(
              JSON.stringify([
                code,
                html,
                serviceCode,
                call.start,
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
          const script = selected.length
            ? '([' +
              [...selected.map((item) => item.args), args].map((row) => '[' + row + ']').join(',') +
              ']).forEach(a=>(' +
              launch.toString() +
              ')(...a))'
            : '(' + launch.toString() + ')(' + args + loader + ')'
          bytes = gzipSync(script).length
          if (bytes >= 2048) decision = 'budget'
          else {
            selected.push({ key, call, args, path })
            plan = {
              script,
              paths: selected.map((item) => item.path),
              mount,
              keys: selected.map((item) => item.key),
            }
            if (module) {
              plan.clientId = '\0better-csr-client:' + entry
              clients.set(plan.clientId, module)
              plan.ref = this.emitFile({
                type: 'chunk',
                id: plan.clientId,
                name: 'aq-client',
                preserveSignature: 'strict',
              })
            }
            if (micro)
              this.emitFile({
                type: 'asset',
                fileName: asset,
                source: decoder,
              })
          }
        }
        const startupCandidate = Boolean(
          supported && !reason && binding && path && (!endpoints || endpoints.includes(path)),
        )
        onReport?.({
          entry,
          ...(pages ? { html: document, route } : {}),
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
      plans.set(filename, plan)
      // Use the build host's own mapper only for source-map builds.
      const edits = []
      for (const { key, call } of selected) {
        edits.push(
          [
            call.start,
            '(((claim)=>typeof claim==="function"?claim():void 0)(globalThis.' + key + ') ?? ',
          ],
          [call.end, ')'],
        )
      }
      if (maps) {
        try {
          const host = createRequire(import.meta.resolve('vite'))
          const { RolldownMagicString } = host('rolldown')
          const source = new RolldownMagicString(code)
          for (const [offset, text] of edits) source.appendLeft(offset, text)
          return {
            code: source.toString(),
            map: JSON.parse(
              source.generateMap({ hires: true, source: id, includeContent: true }).toString(),
            ),
          }
        } catch {
          plans.delete(filename)
          if (strict) this.error('Source map generation unavailable')
          this.warn('Better CSR skipped entry because the Vite source mapper is unavailable')
          return
        }
      }
      for (const [offset, text] of edits.reverse())
        code = code.slice(0, offset) + text + code.slice(offset)
      return { code, map: null }
    },
    buildEnd(error) {
      if (!error && required && plans.size !== inputs.size)
        this.error('Approved entry was not eligible or was not found')
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        if (mode !== 'explicit') return
        const routes = []
        for (const { entry, document, approve } of inputs.values()) {
          const plan = plans.get(resolve(root, document))
          const html = bundle[document]?.source
          if (!plan?.emitted || typeof html !== 'string') {
            if (required) this.error('Missing Better CSR bootstrap in ' + document)
            continue
          }
          if (required && !html.includes(plan.emitted))
            this.error('Missing Better CSR bootstrap in ' + document)
          // A post HTML hook may have removed or replaced the owning module.
          if (
            !html.includes(plan.emitted) ||
            scriptCount(html) !== plan.expectedScripts ||
            !ownsHandoff(plan, bundle[plan.chunk], html, base)
          ) {
            if (required) this.error('Approved module missing or conflicting HTML in ' + document)
            bundle[document].source = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (tag) =>
              plan.keys.some((key) => tag.includes(key)) ||
              (tag.includes('__BETTER_CSR_DISABLED__') && tag.includes('better-csr:disable'))
                ? ''
                : tag,
            )
            onReport?.({ entry, decision: 'unsupported-document' })
            continue
          }
          if (onManifest)
            routes.push({
              route: approve.route,
              html: document,
              entry,
              requests: plan.paths.slice(),
            })
        }
        routes.sort((a, b) => (a.route < b.route ? -1 : a.route > b.route ? 1 : 0))
        onManifest?.({ version: 1, routes })
      },
    },
    transformIndexHtml(html, ctx) {
      if (mode !== 'explicit' || !allowed) return
      const plan = plans.get(ctx.filename)
      const singleEntry = scriptCount(html) === 1
      if (rendering && base === '/' && ctx.filename === resolve(root, 'index.html')) {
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
      if (!plan || html.includes(plan.script)) return html
      // A later transform can remove the consumer or move it into another entry.
      // Do not dispatch when this document no longer owns the handoff.
      const chunk = ctx.chunk
      if (!singleEntry || !ownsHandoff(plan, chunk, html, base)) {
        if (strict) throw new Error('Approved entry missing from output document')
        onReport?.({ decision: 'unsupported-document' })
        return html
      }
      plan.expectedScripts = scriptCount(html) + 1
      plan.chunk = chunk.fileName
      let script = plan.script
      if (plan.ref) {
        const file = Object.values(ctx.bundle).find((item) => item.facadeModuleId === plan.clientId)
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
        script = script.replace('AQ_CLIENT_CHUNK', file.fileName)
      }
      plan.emitted = script
      return {
        html,
        tags: [{ tag: 'script', children: script, injectTo: 'head' }],
      }
    },
  }
}
