import { readFileSync, realpathSync } from 'node:fs'
import { relative, isAbsolute } from 'node:path'

// Strip type syntax before validating a sibling module's original source.
// The caller also validates the final code returned by the Vite pipeline.
export async function parseSibling(ctx, code, id) {
  if (id.endsWith('.js')) return ctx.parse(code)
  const { transformWithOxc } = await import('vite')
  return ctx.parse((await transformWithOxc(code, id)).code)
}

// A closed grammar for a single imported, stateless service.
// No source is executed here. Only known AST shapes generate code.
export function serviceDemand(ast) {
  const [imp, first] = ast.body
  if (
    imp?.type !== 'ImportDeclaration' ||
    imp.specifiers.length !== 1 ||
    !localSpecifier(imp.source.value) ||
    ast.body.slice(1).some((n) => n.source || n.type === 'ImportDeclaration')
  )
    return
  const [spec] = imp.specifiers
  const decl = first?.kind === 'const' && first.declarations[0]
  const call = decl?.init
  if (
    !['ImportSpecifier', 'ImportDefaultSpecifier'].includes(spec.type) ||
    !decl ||
    !decl.id.name ||
    call?.type !== 'CallExpression' ||
    call.optional ||
    call.arguments.length ||
    call.callee.name !== spec.local.name
  )
    return
  return {
    call,
    binding: decl.id.name,
    file: imp.source.value,
    name: spec.type === 'ImportDefaultSpecifier' ? 'default' : spec.imported.name,
  }
}

function localSpecifier(value) {
  return typeof value === 'string' && /^(?:\.\.?\/|@\/|[\w-]+\/)[\w./-]+$/.test(value)
}

// Follow a single explicit re-export per module. Compare the source contract
// with Vite's transformed contract at every hop. No fan-out or package imports.
export async function resolveService(ctx, root, importer, demand, entries) {
  const seen = new Set([importer])
  const sources = []
  let { file, name } = demand
  for (let depth = 0; depth < 4; depth++) {
    const target = await ctx.resolve(file, importer)
    if (
      !target ||
      target.external ||
      !/\.[jt]sx?$/.test(target.id) ||
      !isAbsolute(target.id) ||
      entries.has(target.id) ||
      seen.has(target.id)
    )
      return
    const path = relative(realpathSync(root), realpathSync(target.id)).replaceAll('\\', '/')
    if (isAbsolute(path) || path.startsWith('../') || path.split('/').includes('node_modules'))
      return
    seen.add(target.id)
    const code = readFileSync(target.id, 'utf8')
    const source = verifyService(await parseSibling(ctx, code, target.id), name)
    if (!source) return
    const loaded = await ctx.load({ id: target.id })
    const transformed = verifyService(ctx.parse(loaded.code), name)
    if (JSON.stringify(source) !== JSON.stringify(transformed)) return
    sources.push(code)
    if (source.path) return { contract: source, code: JSON.stringify(sources) }
    importer = target.id
    file = source.file
    name = source.name
  }
}

export function verifyService(ast, name) {
  if (ast.body.length !== 1 || !name) return
  const [exp] = ast.body
  const named = exp.type === 'ExportNamedDeclaration'
  if (named && exp.source && exp.specifiers.length === 1) {
    const [spec] = exp.specifiers
    if (
      spec.type === 'ExportSpecifier' &&
      spec.exported.name === name &&
      spec.local.name &&
      localSpecifier(exp.source.value)
    )
      return { file: exp.source.value, name: spec.local.name }
    return
  }
  let fn = exp.declaration
  if (
    !fn ||
    (named ? name === 'default' : exp.type !== 'ExportDefaultDeclaration' || name !== 'default')
  )
    return
  if (fn.type === 'VariableDeclaration') {
    if (fn.kind !== 'const' || fn.declarations.length !== 1) return
    const [decl] = fn.declarations
    if (decl.id.name !== name || name === 'fetch') return
    fn = decl.init
  } else if (named && fn.id?.name !== name) return
  if (
    !['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(fn?.type) ||
    fn.id?.name === 'fetch' ||
    fn.generator ||
    fn.async ||
    fn.params.length
  )
    return
  let result = fn.body
  if (result.type === 'BlockStatement') {
    if (result.body.length !== 1 || result.body[0].type !== 'ReturnStatement') return
    result = result.body[0].argument
  }
  if (validFetch(result)) return { path: result.arguments[0].value, critical: criticalFlag(result) }
  if (
    result?.type !== 'CallExpression' ||
    result.optional ||
    !member(result.callee, 'then') ||
    !validFetch(result.callee.object) ||
    result.arguments.length !== 1
  )
    return
  const [arrow] = result.arguments
  if (
    arrow.type !== 'ArrowFunctionExpression' ||
    arrow.async ||
    arrow.params.length !== 1 ||
    !arrow.params[0].name ||
    arrow.body.type !== 'CallExpression' ||
    arrow.body.optional ||
    arrow.body.arguments.length ||
    !member(arrow.body.callee, 'json') ||
    arrow.body.callee.object.name !== arrow.params[0].name
  )
    return
  return {
    path: result.callee.object.arguments[0].value,
    micro: true,
    critical: criticalFlag(result.callee.object),
  }
}

function member(node, name) {
  return (
    node?.type === 'MemberExpression' &&
    !node.optional &&
    !node.computed &&
    node.property.name === name
  )
}

// Only a literal boolean is a marker. Leave all other properties for
// the adapter's exact options check, including duplicates and spreads.
export function criticalFlag(call) {
  const options = call.arguments[1]
  if (options?.type !== 'ObjectExpression') return
  const flag = options.properties.find((p) => !p.computed && p.key?.name === 'critical')
  if (
    flag?.kind === 'init' &&
    flag.value.type === 'Literal' &&
    typeof flag.value.value === 'boolean'
  )
    return flag.value.value
}

export function publicPath(value) {
  return typeof value === 'string' && /^\/api\/[a-zA-Z0-9_-]+(?:\.json)?$/.test(value)
}

export function endpointTemplate(value) {
  return typeof value === 'string' && /^\/api\/[\w-]+\/:id(?:\.json)?$/.test(value)
}

export function validFetch(call, approvedPath) {
  if (
    call?.type !== 'CallExpression' ||
    call.callee.name !== 'fetch' ||
    call.optional ||
    call.arguments.length !== 2
  )
    return false
  const [path, init] = call.arguments
  return (
    (publicPath(approvedPath) ||
      endpointTemplate(approvedPath) ||
      (path.type === 'Literal' &&
        typeof path.value === 'string' &&
        /^\/api\/[a-zA-Z0-9_-]+\.json$/.test(path.value))) &&
    init.type === 'ObjectExpression' &&
    init.properties.length === (criticalFlag(call) === undefined ? 2 : 3) &&
    Object.entries({ credentials: 'omit', redirect: 'error' }).every(([key, value]) =>
      init.properties.some(
        (p) =>
          !p.computed &&
          p.key?.name === key &&
          p.value?.type === 'Literal' &&
          p.value.value === value,
      ),
    )
  )
}

// Only fold primitive strings. Never coerce objects or read getters.
function staticString(node, constants) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'Identifier') return constants.get(node.name)
  if (node?.type !== 'TemplateLiteral') return
  let text = node.quasis[0].value.cooked
  for (const [i, expression] of node.expressions.entries()) {
    const value =
      expression.type === 'Identifier'
        ? constants.get(expression.name)
        : expression.type === 'Literal'
          ? expression.value
          : undefined
    if (typeof value !== 'string' || text.length + value.length > 2048) return
    text += value + node.quasis[i + 1].value.cooked
  }
  return text
}

// Recognize just location.pathname.split('/')[N], where N is the sole
// approved parameter position. No user functions run during resolution.
function routeSegment(node, index) {
  const split = node?.object
  const pathname = split?.callee?.object
  return (
    node?.type === 'MemberExpression' &&
    node.computed &&
    !node.optional &&
    node.property.type === 'Literal' &&
    node.property.value === index &&
    split.type === 'CallExpression' &&
    !split.optional &&
    split.arguments.length === 1 &&
    split.arguments[0].type === 'Literal' &&
    split.arguments[0].value === '/' &&
    member(split.callee, 'split') &&
    member(pathname, 'pathname') &&
    pathname.object.name === 'location'
  )
}

function routeEndpoint(node, index, bindings) {
  if (node?.type !== 'TemplateLiteral' || node.expressions.length !== 1) return
  const [param] = node.expressions
  if (!routeSegment(param, index) && !(param.type === 'Identifier' && bindings.has(param.name)))
    return
  const path = node.quasis[0].value.cooked + ':id' + node.quasis[1].value.cooked
  if (endpointTemplate(path)) return path
}

// No imports, shadowing or intervening effects are allowed by the caller.
// Fold only explicitly allowlisted endpoints to avoid exposing built-in defines.
export function startupPrefix(ast, multiple, endpoints, index) {
  const bindings = new Set()
  const prefix = new Map()
  const constants = new Map()
  const options = new Map()
  for (const statement of ast.body) {
    if (statement.kind !== 'const') break
    const { id, init } = statement.declarations[0]
    if (id.type !== 'Identifier') break
    if (endpoints && statement.declarations.length === 1 && !prefix.size) {
      if (
        init?.type === 'ObjectExpression' &&
        init.properties.every(
          (p) =>
            p.type === 'Property' &&
            p.kind === 'init' &&
            !p.computed &&
            ['credentials', 'critical', 'redirect'].includes(p.key.name) &&
            p.value.type === 'Literal' &&
            ['boolean', 'string'].includes(typeof p.value.value),
        )
      ) {
        options.set(id.name, init)
        continue
      }
      if (index && routeSegment(init, index)) {
        bindings.add(id.name)
        continue
      }
      const value = staticString(init, constants)
      if (typeof value === 'string' && value.length <= 2048) {
        constants.set(id.name, value)
        continue
      }
    }
    if (init?.type !== 'CallExpression' || init.callee.name !== 'fetch') break
    const path = index
      ? routeEndpoint(init.arguments[0], index, bindings)
      : endpoints
        ? staticString(init.arguments[0], constants)
        : init.arguments[0]?.value
    const [url, config] = init.arguments
    const resolved =
      init.arguments.length === 2 && config.type === 'Identifier' && options.get(config.name)
    const call = resolved ? { ...init, arguments: [url, resolved] } : init
    const valid = endpoints ? endpoints.includes(path) && validFetch(call, path) : validFetch(call)
    const critical = criticalFlag(call)
    prefix.set(init, { binding: id.name, valid, path, critical })
    if (!multiple || statement.declarations.length !== 1 || !valid || critical !== true) break
  }
  return prefix
}
