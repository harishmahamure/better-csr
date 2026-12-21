import './critical.css'
import { createElement, useEffect, useState } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { publicView } from '../public-view.js'
import { content } from './content.js'

const root = document.getElementById('root')
const mode = root.dataset.aqRender
function App() {
  const [data, setData] = useState()
  useEffect(() => {
    window.dispatchEvent(new Event('aq:commit'))
    if (mode === 'static') return
    const controller = new AbortController()
    fetch('/api/catalog.json', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error()
        return response.json()
      })
      .then((value) => {
        if (typeof value.title !== 'string') throw new Error()
        if (!controller.signal.aborted) setData(value.title)
      })
      .catch(() => {
        if (!controller.signal.aborted) setData('Catalog unavailable')
      })
    return () => controller.abort()
  }, [])
  return publicView(createElement, { ...content, shell: mode !== 'static' }, data)
}
if (mode === 'shell' || mode === 'static') hydrateRoot(root, createElement(App))
else createRoot(root).render(createElement(App))
