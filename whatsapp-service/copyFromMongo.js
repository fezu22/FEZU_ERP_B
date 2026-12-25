import { MongoClient } from 'mongodb'
import { ARRAY_COLLECTIONS, OBJECT_KEYS } from '../src/models/documents.js'
import { callApi } from './api.js'
import { UNUSED_TYPES } from './authState.js'

const PART = 500

// Reads everything from MongoDB and stores it in the SQL database. MongoDB is only read, and
// running this again replaces the SQL copy with the current MongoDB data.
export async function copyFromMongo() {
  const client = new MongoClient(process.env.MONGODB_URI)
  await client.connect()
  try {
    const mongo = client.db(process.env.MONGODB_DB || 'kataSys')
    const read = (name) => mongo.collection(name).find({}).toArray()
    if (await mongo.collection('meta').findOne({ id: 'pending-bulk-recovery' })) throw new Error('MongoDB holds an unfinished bulk recovery.')

    const counts = {}
    const snapshot = {}
    for (const name of ARRAY_COLLECTIONS) {
      snapshot[name] = (await read(name)).map(({ _id, __v, ...row }) => row)
      counts[name] = snapshot[name].length
    }
    for (const { id, value } of await read('meta')) if (OBJECT_KEYS.includes(id)) snapshot[id] = value
    await callApi('/import/snapshot', { snapshot })

    const withId = (row) => ({ ...row, _id: String(row._id) })
    const users = (await read('users')).map(withId)
    await callApi('/import/users', { rows: users })
    counts.users = users.length

    for (const [part, collection, map] of [
      ['notifications', 'notifications', withId],
      ['whatsapp-auth', 'whatsappauths', ({ key, value }) => ({ key, value })],
    ]) {
      const rows = (await read(collection)).map(map).filter(({ key = '' }) => !UNUSED_TYPES.some((type) => key.includes(`:key:${type}:`)))
      for (let index = 0; index === 0 || index < rows.length; index += PART) {
        await callApi(`/import/${part}`, { rows: rows.slice(index, index + PART), reset: index === 0 })
      }
      counts[collection] = rows.length
    }
    return { copied: counts }
  } finally {
    await client.close()
  }
}
