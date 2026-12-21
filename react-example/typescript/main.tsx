import type {} from '@harishmahamure/better-csr/fetch'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

interface User {
  id: number
  name: string
}

function Directory() {
  const [users, setUsers] = useState<User[] | null | 'error'>(null)
  useEffect(() => {
    const directory = fetch('/api/users.json', {
      critical: true,
      credentials: 'omit',
      redirect: 'error',
    })
    directory
      .then(async (response) => {
        if (!response.ok) throw new Error('Directory unavailable')
        const data: unknown = await response.json()
        if (
          !Array.isArray(data) ||
          !data.every((item) => typeof item?.name === 'string' && typeof item.id === 'number')
        )
          throw new Error('Invalid directory')
        setUsers(data)
      })
      .catch(() => setUsers('error'))
  }, [])
  return (
    <section
      ref={(node) => {
        if (node && users !== null) document.getElementById('directory-intro')?.remove()
      }}
    >
      {users === null
        ? null
        : users === 'error'
          ? 'Directory unavailable'
          : users.map((user) => <p key={user.id}>{user.name}</p>)}
    </section>
  )
}

createRoot(document.querySelector('main')!).render(<Directory />)
