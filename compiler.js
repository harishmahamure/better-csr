// Strip type syntax before validating a sibling module's original source.
// The caller also validates the final code returned by the Vite pipeline.
export async function parseSibling(ctx, code, id) {
  if (!id.endsWith('.ts')) return ctx.parse(code)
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
    !/^\.\/[\w-]+\.(js|ts)$/.test(imp.source.value) ||
    ['./main.js', './main.ts'].includes(imp.source.value) ||
    ast.body.slice(1).some((n) => n.source || n.type === 'ImportDeclaration')
  )
    return
  const [spec] = imp.specifiers
  const decl = first?.kind === 'const' && first.declarations[0]
  const call = decl?.init
  if (
    spec.type !== 'ImportSpecifier' ||
    !decl?.id.name ||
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
    name: spec.imported.name,
  }
}

export function verifyService(ast, name) {
  const [exp] = ast.body
  const fn = exp?.declaration
  if (
    ast.body.length !== 1 ||
    exp.type !== 'ExportNamedDeclaration' ||
    fn?.type !== 'FunctionDeclaration' ||
    fn.id.name !== name ||
    name === 'fetch' ||
    fn.generator ||
    fn.async ||
    fn.params.length ||
    fn.body.body.length !== 1
  )
    return
  const [statement] = fn.body.body
  if (statement.type !== 'ReturnStatement') return
  const result = statement.argument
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

export function validFetch(call) {
  if (
    call?.type !== 'CallExpression' ||
    call.callee.name !== 'fetch' ||
    call.optional ||
    call.arguments.length !== 2
  )
    return false
  const [path, init] = call.arguments
  return (
    path.type === 'Literal' &&
    typeof path.value === 'string' &&
    /^\/api\/[a-zA-Z0-9_-]+\.json$/.test(path.value) &&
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
