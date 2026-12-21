import { setTimeout as sleep } from 'node:timers/promises'

export const endpoint = 'https://dummyjson.com/users?limit=10'

// Keep browser traffic same-origin. Never forward cookies or client headers.
export async function serveUsers(res, minimumMs = 0) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json')
  try {
    const wait = sleep(minimumMs)
    const response = await fetch(endpoint, {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      cache: 'no-store',
    })
    if (!response.ok) throw new Error('Upstream HTTP ' + response.status)
    const { users } = await response.json()
    const directory = users.map(({ id, firstName, lastName, address, email }) => ({
      id,
      name: firstName + ' ' + lastName,
      city: address.city,
      email,
    }))
    await wait
    res.end(JSON.stringify(directory))
  } catch {
    res.writeHead(502).end(JSON.stringify({ error: 'Directory unavailable' }))
  }
}
