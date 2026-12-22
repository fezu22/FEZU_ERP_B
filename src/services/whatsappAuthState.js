import { BufferJSON, initAuthCreds, proto } from '@whiskeysockets/baileys'
import { WhatsAppAuth } from '../models/WhatsAppAuth.js'

const encode = (value) => JSON.stringify(value, BufferJSON.replacer)
const decode = (value) => JSON.parse(value, BufferJSON.reviver)
const prefixFor = (userId) => `user:${encodeURIComponent(String(userId))}:`

export async function useMongoAuthState(userId) {
  const prefix = prefixFor(userId)
  const credsKey = `${prefix}creds`
  const savedCreds = await WhatsAppAuth.findOne({ key: credsKey }).lean()
  const state = {
    creds: savedCreds ? decode(savedCreds.value) : initAuthCreds(),
    keys: {
      async get(type, ids) {
        const keys = {}
        await Promise.all(ids.map(async (id) => {
          const row = await WhatsAppAuth.findOne({ key: `${prefix}key:${type}:${encodeURIComponent(id)}` }).lean()
          if (row) {
            const value = decode(row.value)
            keys[id] = type === 'app-state-sync-key' && value
              ? proto.Message.AppStateSyncKeyData.fromObject(value)
              : value
          }
        }))
        return keys
      },
      async set(data) {
        const operations = []
        for (const [type, entries] of Object.entries(data || {})) {
          for (const [id, value] of Object.entries(entries || {})) {
            const key = `${prefix}key:${type}:${encodeURIComponent(id)}`
            if (value === null || value === undefined) operations.push({ deleteOne: { filter: { key } } })
            else operations.push({ updateOne: { filter: { key }, update: { $set: { value: encode(value) } }, upsert: true } })
          }
        }
        if (operations.length) await WhatsAppAuth.bulkWrite(operations, { ordered: false })
      },
    },
  }
  return {
    state,
    async saveCreds() {
      await WhatsAppAuth.updateOne({ key: credsKey }, { $set: { value: encode(state.creds) } }, { upsert: true })
    },
    async clearState() {
      await WhatsAppAuth.deleteMany({ key: { $regex: `^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` } })
    },
  }
}

export async function listSavedWhatsAppUserIds() {
  const rows = await WhatsAppAuth.find({ key: /:creds$/ }).select('key').lean()
  return rows.map(({ key }) => decodeURIComponent(key.slice('user:'.length, -':creds'.length)))
}
