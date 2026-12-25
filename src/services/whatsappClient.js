import { env } from '../config/env.js'
import { whatsappJob } from '../domain/whatsappEvents.js'
import { getSnapshot } from '../store/snapshotStore.js'

// WhatsApp needs a connection that stays open all day, so it runs as its own small service.
export async function callWhatsApp(path, body) {
  if (!env.whatsappServiceUrl) throw new Error('The WhatsApp service is not set up.')
  let response
  try {
    response = await fetch(`${env.whatsappServiceUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.internalSecret}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    })
  } catch (error) {
    console.error('WhatsApp service unreachable:', error.message)
    throw new Error('The WhatsApp service could not be reached.')
  }
  const result = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(result.error || `The WhatsApp service answered ${response.status}.`)
    error.status = response.status
    throw error
  }
  return result
}

export async function sendCustomerWhatsAppNotification(command, record, actor) {
  if (!actor?._id || !env.whatsappServiceUrl) return
  const database = whatsappJob(command, record, await getSnapshot())
  if (database) await callWhatsApp('/notify', { userId: String(actor._id), command, record, database })
}
