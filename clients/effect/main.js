import { createElement, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

function App() {
  const [title, setTitle] = useState('Loading catalog…')
  useEffect(() => {
    const catalog = fetch('/api/catalog.json', {
      critical: true,
      credentials: 'omit',
      redirect: 'error',
    })
    catalog
      .then((r) => r.json())
      .then((data) => setTitle(data.title))
      .catch(() => setTitle('Failed'))
  }, [])
  return title
}
createRoot(document.querySelector('main')).render(createElement(App))
