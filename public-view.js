// This closed tree is shared by the build and the first browser render.
// Only explicitly public, plain text fields are accepted.
export function publicView(h, { title, summary, shell }, data) {
  return h(
    'main',
    null,
    h('h1', null, title),
    h('p', null, summary),
    shell
      ? h(
          'section',
          { 'aria-live': 'polite', 'aria-busy': data === undefined },
          data ?? 'Loading catalog…',
        )
      : null,
  )
}
