import { BufferJSON, initAuthCreds, proto } from '@whiskeysockets/baileys'
import { callApi } from './api.js'

const encode = (value) => JSON.stringify(value, BufferJSON.replacer)
const decode = (value) => JSON.parse(value, BufferJSON.reviver)
const prefixFor = (userId) => `user:${encodeURIComponent(String(userId))}:`

// Baileys saves one of these for every incoming message, to read poll votes and similar replies.
// The shop only sends messages, so they would fill the database for nothing.
export const UNUSED_TYPES = ['message-secret']

// The login is read once when a session starts. After that it is answered from memory, and
// every change is written to the database in the order it happened.
export async function useStoredAuthState(userId) {
  const prefix = prefixFor(userId)
  const credsKey = `${prefix}creds`
  const { rows } = await callApi(`/whatsapp-auth?prefix=${encodeURIComponent(prefix)}`)
  const stored = new Map(rows.map((row) => [row.key, row.value]))
  // Changes that arrive while a write is under way go out together in the next one.
  let pending = new Map()
  let running = null
  let queued = null
  const flush = async () => {
    const changes = [...pending]
    pending = new Map()
    if (!changes.length) return
    await callApi('/whatsapp-auth', {
      set: changes.filter(([, value]) => value !== null).map(([key, value]) => ({ key, value })),
      remove: changes.filter(([, value]) => value === null).map(([key]) => key),
    })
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
      await callApi('/whatsapp-auth', { clearPrefix: prefix })
    },
  }
}

export async function listSavedWhatsAppUserIds() {
  const { keys } = await callApi('/whatsapp-auth')
  return keys.map((key) => decodeURIComponent(key.slice('user:'.length, -':creds'.length)))
}
