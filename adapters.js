import { dirname, resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { criticalFlag, parseSibling, validFetch } from './compiler.js'

function fields(node, keys, optional = []) {
  if (node?.type !== 'ObjectExpression') return
  const result = Object.create(null)
  for (const property of node.properties) {
    const key = property.key?.name
    if (
      property.computed ||
      property.kind !== 'init' ||
      (!keys.includes(key) && !optional.includes(key)) ||
      key in result
    )
      return
    result[key] = property.value
  }
  if (keys.every((key) => key in result)) return result
}

function axiosOptions(node) {
  const options = fields(node, ['adapter', 'withCredentials', 'withXSRFToken', 'fetchOptions'])
  return (
    options?.adapter.value === 'fetch' &&
    options.withCredentials.value === false &&
    options.withXSRFToken.value === false &&
    fields(options.fetchOptions, ['redirect'])?.redirect.value === 'error'
  )
}

function method(call, target, name) {
  const m = call?.callee
  return (
    call?.type === 'CallExpression' &&
    !call.optional &&
    m.type === 'MemberExpression' &&
    !m.computed &&
    !m.optional &&
    m.object.name === target &&
    m.property.name === name
  )
}

function declaration(node) {
  if (node?.kind === 'const' && node.declarations.length === 1 && node.declarations[0].id.name)
    return node.declarations[0]
}

function defaultImport(node, source) {
  if (
    node?.type === 'ImportDeclaration' &&
    node.source.value === source &&
    node.specifiers.length === 1 &&
    node.specifiers[0].type === 'ImportDefaultSpecifier'
  )
    return node.specifiers[0].local.name
}

function configured(ast) {
  const [imp, exp] = ast.body
  const local = defaultImport(imp, 'axios')
  const create = exp?.declaration
  return (
    ast.body.length === 2 &&
    local &&
    exp.type === 'ExportDefaultDeclaration' &&
    method(create, local, 'create') &&
    create.arguments.length === 1 &&
    axiosOptions(create.arguments[0])
  )
}

function queryDemand(ast) {
  const [imp, setup, demand] = ast.body
  const spec = imp.specifiers[0]
  const client = declaration(setup)
  const result = declaration(demand)
  const call = result?.init
  if (
    imp.specifiers.length !== 1 ||
    spec.imported?.name !== 'QueryClient' ||
    client?.init?.type !== 'NewExpression' ||
    client.init.callee.name !== spec.local.name ||
    client.init.arguments.length ||
    !['fetchQuery', 'prefetchQuery', 'ensureQueryData'].some((name) =>
      method(call, client.id.name, name),
    ) ||
    call.arguments.length !== 1
  )
    return
  if (ast.body.slice(3).some((n) => usesClientBeyondLookup(n, client.id.name))) return
  return queryOptions(call, result)
}

// A subsequent cache lookup is safe. Keep mutation, hydration and client
// escape outside this grammar, including inside a lookup's arguments.
function usesClientBeyondLookup(node, name) {
  if (!node || typeof node !== 'object') return false
  if (method(node, name, 'getQueryData')) return node.arguments.some((arg) => mentions(arg, name))
  if (node.type === 'Identifier' && node.name === name) return true
  return Object.values(node).some((value) => usesClientBeyondLookup(value, name))
}

function queryOptions(call, result) {
  const options = fields(
    call.arguments[0],
    ['queryKey', 'queryFn'],
    [
      'staleTime',
      'gcTime',
      'retry',
      'enabled',
      'refetchOnMount',
      'refetchOnWindowFocus',
      'refetchOnReconnect',
    ],
  )
  if (!options) return
  for (const key of ['staleTime', 'gcTime']) {
    const option = options[key]
    if (
      option &&
      (option.type !== 'Literal' || !Number.isSafeInteger(option.value) || option.value < 0)
    )
      return
  }
  for (const key of [
    'retry',
    'enabled',
    'refetchOnMount',
    'refetchOnWindowFocus',
    'refetchOnReconnect',
  ]) {
    const option = options[key]
    if (option && (option.type !== 'Literal' || typeof option.value !== 'boolean')) return
  }
  if (options.enabled?.value === false || options.retry?.value === true) return
  const key = options?.queryKey.elements
  const fn = options?.queryFn
  if (
    !key?.length ||
    key.length > 8 ||
    typeof key[0]?.value !== 'string' ||
    !key.every(
      (item) =>
        item?.type === 'Literal' &&
        (typeof item.value === 'string' ||
          typeof item.value === 'boolean' ||
          Number.isSafeInteger(item.value)),
    ) ||
    fn.type !== 'ArrowFunctionExpression' ||
    fn.async ||
    fn.params.length
  )
    return
  const then = fn.body
  const read = then.callee?.object
  if (
    !validFetch(read) ||
    then.type !== 'CallExpression' ||
    then.callee.computed ||
    then.callee.property.name !== 'then' ||
    then.arguments.length !== 1
  )
    return
  const [decode] = then.arguments
  if (
    decode.type !== 'ArrowFunctionExpression' ||
    decode.params.length !== 1 ||
    !decode.params[0].name ||
    !method(decode.body, decode.params[0].name, 'json') ||
    decode.body.arguments.length
  )
    return
  // Leave the query method, the cache and the decoder in place. Claim only inside queryFn.
  return {
    call: read,
    binding: result.id.name,
    path: read.arguments[0].value,
    owner: 'query',
  }
}

async function pinned(ctx, source, importer, version) {
  const module = await ctx.resolve(source, importer)
  if (!module || module.external) return
  const pkg = await ctx.resolve(source + '/package.json', importer)
  if (!pkg || pkg.external || !module.id.startsWith(dirname(pkg.id) + '/')) return
  const info = JSON.parse(readFileSync(pkg.id, 'utf8'))
  if (info.name === source && info.version === version) return module.id
}

export async function adapterDemand(ctx, ast, id, enabled) {
  const [imp, first] = ast.body
  if (
    enabled.react === true &&
    ['react', 'react-dom/client', 'react/jsx-runtime'].includes(imp?.source?.value)
  ) {
    return reactDemand(ctx, ast, id, enabled.query === true)
  }
  if (
    imp?.type !== 'ImportDeclaration' ||
    ast.body.slice(1).some((n) => n.source || n.type === 'ImportDeclaration')
  )
    return
  const source = imp.source.value
  if (source === '@tanstack/react-query' && enabled.query === true) {
    const query = queryDemand(ast)
    if (query && (await pinned(ctx, source, id, '5.90.12'))) return query
  }
  if (enabled.axios !== true || !['axios', './client.js', './client.ts'].includes(source)) return
  const local = defaultImport(imp, source)
  const result = declaration(first)
  const call = result?.init
  if (ast.body.slice(2).some((n) => mentions(n, local))) return
  if (!local || !method(call, local, 'get')) return
  const [url, options] = call.arguments
  const critical = criticalFlag(call)
  const direct = source === 'axios'
  const nativeKeys = ['adapter', 'withCredentials', 'withXSRFToken', 'fetchOptions']
  const supplied =
    options === undefined && !direct
      ? {}
      : fields(options, direct ? nativeKeys : [], ['critical', 'responseType', 'headers'])
  if (!supplied || (supplied.critical && critical === undefined)) return
  const extraOptions = {}
  if (supplied.responseType) {
    const type = supplied.responseType.value
    if (!['text', 'json', 'arraybuffer', 'blob'].includes(type)) return
    extraOptions.responseType = type
  }
  if (supplied.headers) {
    const accept = fields(supplied.headers, ['Accept'])?.Accept
    if (accept?.type !== 'Literal' || !['application/json', 'text/plain'].includes(accept.value))
      return
    extraOptions.headers = { Accept: accept.value }
  }
  const config = direct && {
    ...options,
    properties: options.properties.filter((p) => nativeKeys.includes(p.key.name)),
  }
  if (typeof url?.value !== 'string' || !/^\/api\/[a-zA-Z0-9_-]+\.json$/.test(url.value)) return
  let target
  if (direct) {
    if (call.arguments.length !== 2 || !axiosOptions(config)) return
    target = await pinned(ctx, source, id, '1.18.1')
  } else {
    if (call.arguments.length !== (options ? 2 : 1)) return
    target = (await ctx.resolve(source, id))?.id
    if (
      target !== resolve(dirname(id), source) ||
      !configured(await parseSibling(ctx, readFileSync(target, 'utf8'), target)) ||
      !configured(ctx.parse((await ctx.load({ id: target })).code)) ||
      !(await pinned(ctx, 'axios', target, '1.18.1'))
    )
      return
  }
  if (!target) return
  const extra = direct
    ? "adapter:'fetch',withCredentials:false,withXSRFToken:false,fetchOptions:{redirect:'error'},"
    : ''
  return {
    call,
    binding: result.id.name,
    path: url.value,
    owner: 'axios',
    module:
      'import client from ' +
      JSON.stringify(target) +
      ';export default (path,signal)=>client.get(path,{' +
      extra +
      '...' +
      JSON.stringify(extraOptions) +
      ',signal})',
  }
}

function mentions(node, name) {
  if (!node || typeof node !== 'object') return false
  if (node.type === 'Identifier' && node.name === name) return true
  return Object.values(node).some((child) => mentions(child, name))
}

function named(node, source, names) {
  return (
    node?.type === 'ImportDeclaration' &&
    node.source.value === source &&
    node.specifiers.length === names.length &&
    node.specifiers.every((s) => names.includes(s.local.name) && s.imported?.name === s.local.name)
  )
}

function invokes(call, name, length) {
  return (
    call?.type === 'CallExpression' &&
    !call.optional &&
    call.callee.name === name &&
    call.arguments.length === length
  )
}

// Only a single unconditional root with no surrounding guards or sibling owners.
async function reactDemand(ctx, ast, id, allowQuery) {
  // Vite strips types and adds the automatic JSX runtime before this post-transform.
  const runtime = ast.body.find((node) => node.source?.value === 'react/jsx-runtime')
  const jsx = runtime?.specifiers?.find((s) => s.imported?.name === 'jsx')?.local.name
  if (
    runtime &&
    (!jsx ||
      runtime.type !== 'ImportDeclaration' ||
      runtime.specifiers.some((s) => !['jsx', 'jsxs', 'Fragment'].includes(s.imported?.name)))
  )
    return
  const statements = ast.body.filter((node) => node !== runtime)
  const imports = jsx ? [] : ['createElement']
  if (jsx && statements[0]?.source?.value === 'react-dom/client') statements.unshift(undefined)
  const [react, dom, query] = statements
  const hook = query?.source?.value === '@tanstack/react-query'
  const strictMode = !hook && react?.specifiers?.some((s) => s.local.name === 'StrictMode')
  if (strictMode) imports.push('StrictMode')
  if (
    statements.length !== (hook ? 6 : 4) ||
    (jsx && hook
      ? react !== undefined
      : !named(react, 'react', hook ? imports : [...imports, 'useEffect', 'useState'])) ||
    !named(dom, 'react-dom/client', ['createRoot'])
  )
    return
  const [app, mount] = statements.slice(-2)
  if (
    app.id?.name === 'document' ||
    app.type !== 'FunctionDeclaration' ||
    app.async ||
    app.generator ||
    app.params.length
  )
    return
  const render = mount.expression
  const root = render?.callee?.object
  const lookup = root?.arguments?.[0]
  const selector = lookup?.arguments?.[0]?.value
  const main = method(lookup, 'document', 'querySelector') && selector === 'main'
  const byId =
    method(lookup, 'document', 'getElementById') &&
    typeof selector === 'string' &&
    /^[a-zA-Z][\w-]*$/.test(selector)
  if (
    !invokes(root, 'createRoot', 1) ||
    render.callee.property?.name !== 'render' ||
    render.callee.computed ||
    render.arguments.length !== 1 ||
    (!main && !byId) ||
    lookup.arguments.length !== 1
  )
    return
  let tree = render.arguments[0]
  if (strictMode) {
    if (
      !invokes(tree, jsx ?? 'createElement', jsx ? 2 : 3) ||
      tree.arguments[0].name !== 'StrictMode'
    )
      return
    if (jsx) tree = fields(tree.arguments[1], ['children'])?.children
    else {
      if (tree.arguments[1].type !== 'Literal' || tree.arguments[1].value !== null) return
      tree = tree.arguments[2]
    }
  }
  const body = app.body.body
  let demand
  if (body.length !== (hook ? 2 : 3) || body.at(-1).type !== 'ReturnStatement') return
  if (hook) {
    const client = declaration(statements[3])
    const props = jsx
      ? fields(tree?.arguments?.[1], ['client', 'children'])
      : fields(tree?.arguments?.[1], ['client'])
    if (
      !allowQuery ||
      mentions(app, client?.id.name) ||
      !named(query, '@tanstack/react-query', ['QueryClient', 'QueryClientProvider', 'useQuery']) ||
      client?.init?.type !== 'NewExpression' ||
      client.init.callee.name !== 'QueryClient' ||
      client.init.arguments.length ||
      !invokes(tree, jsx ?? 'createElement', jsx ? 2 : 3) ||
      tree.arguments[0].name !== 'QueryClientProvider' ||
      props?.client?.name !== client.id.name ||
      !(await pinned(ctx, '@tanstack/react-query', id, '5.90.12'))
    )
      return
    tree = jsx ? props.children : tree.arguments[2]
    const result = declaration(body[0])
    if (!invokes(result?.init, 'useQuery', 1)) return
    demand = queryOptions(result.init, result)
  } else {
    const state = body[0]?.declarations
    const effect = body[1]?.expression
    if (
      body[0]?.kind !== 'const' ||
      state.length !== 1 ||
      state[0].id.type !== 'ArrayPattern' ||
      state[0].id.elements.some((e) => !e?.name) ||
      !invokes(state[0].init, 'useState', 1) ||
      state[0].init.arguments[0].type !== 'Literal' ||
      !invokes(effect, 'useEffect', 2)
    )
      return
    const [fn, dependencies] = effect.arguments
    if (
      fn.type !== 'ArrowFunctionExpression' ||
      fn.params.length ||
      fn.async ||
      dependencies.type !== 'ArrayExpression' ||
      dependencies.elements.length
    )
      return
    const result = declaration(fn.body.body?.[0])
    if (!validFetch(result?.init)) return
    demand = {
      call: result.init,
      binding: result.id.name,
      path: result.init.arguments[0].value,
      owner: 'react',
    }
  }
  if (
    !invokes(tree, jsx ?? 'createElement', jsx ? 2 : 1) ||
    (jsx && !fields(tree.arguments[1], [])) ||
    tree.arguments[0].name !== app.id.name
  )
    return
  const domPackage = await ctx.resolve('react-dom/package.json', id)
  if (!domPackage || domPackage.external) return
  const info = JSON.parse(readFileSync(domPackage.id, 'utf8'))
  const versions = hook ? ['19.3.0'] : ['19.3.0', '18.3.1']
  if (
    info.name !== 'react-dom' ||
    !versions.includes(info.version) ||
    !(await pinned(ctx, 'react', id, info.version))
  )
    return
  const domClient = await ctx.resolve('react-dom/client', id)
  if (!domClient || domClient.external || !domClient.id.startsWith(dirname(domPackage.id) + '/'))
    return
  return demand && { ...demand, mount: main ? { main: true } : { id: selector } }
}
