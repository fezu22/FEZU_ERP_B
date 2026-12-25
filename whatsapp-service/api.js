// Calls to the Fezu ERP API on Cloudflare, which keeps the WhatsApp login in its SQL database.
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function callApi(path, body) {
  const url = `${String(process.env.API_URL).replace(/\/$/, '')}/internal${path}`
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${process.env.INTERNAL_SECRET}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(`${path} answered ${response.status}: ${result.error || ''}`)
      return result
    } catch (error) {
      if (attempt >= 4) throw error
      await wait(attempt * 1000)
    }
  }
}
