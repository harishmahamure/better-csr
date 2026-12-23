import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { createRequestGraph } from '@harishmahamure/better-csr/requests'

const graph = createRequestGraph({
  catalog: {
    async run({ signal }) {
      const response = await fetch('/api/catalog.json', {
        signal,
        credentials: 'omit',
        redirect: 'error',
      })
      if (!response.ok) throw new Error('Catalog unavailable')
      return response.json()
    },
  },
})

function Reader({ field }) {
  const [message, setMessage] = React.useState('Loading…')
  React.useEffect(() => {
    const reader = new AbortController()
    graph.read('catalog', reader.signal).then(
      (data) => {
        if (!reader.signal.aborted) setMessage(data[field])
      },
      () => {
        if (!reader.signal.aborted) setMessage('Catalog unavailable')
      },
    )
    return () => reader.abort()
  }, [field])
  return <p role="status">{message}</p>
}

function Panel({ name, field }) {
  const [open, setOpen] = React.useState(true)
  return (
    <>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Close' : 'Open'} {name}
      </button>
      {open && <Reader field={field} />}
    </>
  )
}

function mount(name, field) {
  const root = createRoot(document.getElementById(name))
  root.render(
    <React.StrictMode>
      <Panel name={name} field={field} />
    </React.StrictMode>,
  )
  return root
}
const summary = mount('summary', 'title')
const details = mount('details', 'description')
function cleanup() {
  summary.unmount()
  details.unmount()
  graph.dispose()
}
if (import.meta.hot) import.meta.hot.dispose(cleanup)
