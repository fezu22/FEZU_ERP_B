import { all, batch, statement } from '../db/client.js'

// Loaded on first use: it is large, and most requests do not need it.
export const loadBaileys = () => import('@whiskeysockets/baileys')

const UPSERT = 'INSERT INTO whatsapp_auth (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'
const encoder = (BufferJSON) => (value) => JSON.stringify(value, BufferJSON.replacer)
const decoder = (BufferJSON) => (value) => JSON.parse(value, BufferJSON.reviver)
const prefixFor = (userId) => `user:${encodeURIComponent(String(userId))}:`

// Baileys saves one of these for every incoming message, to read poll votes and similar replies.
// The shop only sends messages, so they would fill the database for nothing.
export const UNUSED_TYPES = ['message-secret']

// The login is read once when a session starts. After that it is answered from memory, and
// every change is written to the database in the order it happened.
export async function useStoredAuthState(userId) {
  const { BufferJSON, initAuthCreds, proto } = await loadBaileys()
  const encode = encoder(BufferJSON)
  const decode = decoder(BufferJSON)
  const prefix = prefixFor(userId)
  const credsKey = `${prefix}creds`
  const rows = await all('SELECT key, value FROM whatsapp_auth WHERE key >= ? AND key < ?', prefix, `${prefix}\uffff`)
  const stored = new Map(rows.map((row) => [row.key, row.value]))
  // Changes that arrive while a write is under way go out together in the next one.
  let pending = new Map()
  let running = null
  let queued = null
  const flush = async () => {
    const changes = [...pending]
    pending = new Map()
    if (!changes.length) return
    await batch(changes.map(([key, value]) => (value === null
      ? statement('DELETE FROM whatsapp_auth WHERE key = ?', key)
      : statement(UPSERT, key, value))))
  }
  const start = () => {
    const work = flush()
    running = work.catch(() => {}).then(() => { running = null })
    return work
  }
  const write = (changes) => {
    for (const [key, value] of changes) pending.set(key, value)
    if (!running) return start()
    queued ||= running.then(() => { queued = null; return start() })
    return queued
  }
  const state = {
    creds: stored.has(credsKey) ? decode(stored.get(credsKey)) : initAuthCreds(),
    keys: {
      async get(type, ids) {
        const keys = {}
        for (const id of ids) {
          const saved = stored.get(`${prefix}key:${type}:${encodeURIComponent(id)}`)
          if (!saved) continue
          const value = decode(saved)
          keys[id] = type === 'app-state-sync-key' && value ? proto.Message.AppStateSyncKeyData.fromObject(value) : value
        }
        return keys
      },
      async set(data) {
        const changes = []
        for (const [type, entries] of Object.entries(data || {})) {
          if (UNUSED_TYPES.includes(type)) continue
          for (const [id, entry] of Object.entries(entries || {})) {
            const key = `${prefix}key:${type}:${encodeURIComponent(id)}`
            if (entry === null || entry === undefined) {
              if (stored.delete(key)) changes.push([key, null])
              continue
            }
            const value = encode(entry)
            if (stored.get(key) === value) continue
            stored.set(key, value)
            changes.push([key, value])
          }
        }
        if (changes.length) await write(changes)
      },
    },
  }
  return {
    state,
    async saveCreds() {
      const value = encode(state.creds)
      if (stored.get(credsKey) === value) return
      stored.set(credsKey, value)
      await write([[credsKey, value]])
    },
    async clearState() {
      stored.clear()
      pending.clear()
      await running
      await batch([statement('DELETE FROM whatsapp_auth WHERE key >= ? AND key < ?', prefix, `${prefix}\uffff`)])
    },
  }
}

export async function listSavedWhatsAppUserIds() {
  const rows = await all("SELECT key FROM whatsapp_auth WHERE key LIKE '%:creds'")
  return rows.map(({ key }) => decodeURIComponent(key.slice('user:'.length, -':creds'.length)))
}
