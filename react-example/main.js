import { createElement, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

function Directory() {
  const [users, setUsers] = useState(null)
  useEffect(() => {
    const catalog = fetch('/api/users.json', {
      critical: true,
      credentials: 'omit',
      redirect: 'error',
    })
    catalog
      .then((response) => {
        if (!response.ok) throw new Error('Directory unavailable')
        return response.json()
      })
      .then(setUsers)
      .catch(() => setUsers('error'))
  }, [])

  return createElement(
    'div',
    {
      ref: (node) => {
        if (node && users !== null) window.dispatchEvent(new Event('aq:commit'))
      },
    },
    users === null
      ? document.getElementById('aq-loader')
        ? null
        : createElement(
            'aside',
            { className: 'loading-screen' },
            createElement('span', { role: 'status' }, 'Getting your app ready…'),
          )
      : users === 'error'
        ? createElement('p', { role: 'alert' }, 'Unable to load users. Please reload the page.')
        : createElement(
            'div',
            null,
            createElement('h1', null, 'People'),
            createElement('p', null, 'Team directory'),
            createElement(
              'section',
              null,
              users.map(({ id, name, city, email }) =>
                createElement(
                  'a',
                  { key: id, href: 'mailto:' + email, title: email },
                  createElement(
                    'b',
                    null,
                    name
                      .split(' ')
                      .map((part) => part[0])
                      .join(''),
                  ),
                  createElement(
                    'div',
                    null,
                    createElement('strong', null, name),
                    createElement('small', null, city),
                  ),
                ),
              ),
            ),
          ),
  )
}
createRoot(document.querySelector('main')).render(createElement(Directory))
