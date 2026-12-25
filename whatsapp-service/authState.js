import { BufferJSON, initAuthCreds, proto } from '@whiskeysockets/baileys'
import { callApi } from './api.js'

const encode = (value) => JSON.stringify(value, BufferJSON.replacer)
const decode = (value) => JSON.parse(value, BufferJSON.reviver)
const prefixFor = (userId) => `user:${encodeURIComponent(String(userId))}:`

// The login is read once when a session starts. After that it is answered from memory, and
// every change is written to the database in the order it happened.
export async function useStoredAuthState(userId) {
  const prefix = prefixFor(userId)
  const credsKey = `${prefix}creds`
  const { rows } = await callApi(`/whatsapp-auth?prefix=${encodeURIComponent(prefix)}`)
  const stored = new Map(rows.map((row) => [row.key, row.value]))
  let writes = Promise.resolve()
  const write = (change) => {
    const result = writes.then(() => callApi('/whatsapp-auth', change))
    writes = result.catch(() => {})
    return result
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
        const set = []
        const remove = []
        for (const [type, entries] of Object.entries(data || {})) {
          for (const [id, entry] of Object.entries(entries || {})) {
            const key = `${prefix}key:${type}:${encodeURIComponent(id)}`
            if (entry === null || entry === undefined) {
              if (stored.delete(key)) remove.push(key)
              continue
            }
            const value = encode(entry)
            if (stored.get(key) === value) continue
            stored.set(key, value)
            set.push({ key, value })
          }
        }
        if (set.length || remove.length) await write({ set, remove })
      },
    },
  }
  return {
    state,
    async saveCreds() {
      const value = encode(state.creds)
      if (stored.get(credsKey) === value) return
      stored.set(credsKey, value)
      await write({ set: [{ key: credsKey, value }] })
    },
    async clearState() {
      stored.clear()
      await write({ clearPrefix: prefix })
    },
  }
}

export async function listSavedWhatsAppUserIds() {
  const { keys } = await callApi('/whatsapp-auth')
  return keys.map((key) => decodeURIComponent(key.slice('user:'.length, -':creds'.length)))
}
