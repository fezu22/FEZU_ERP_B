import { timingSafeEqual } from 'node:crypto'
import express, { Router } from 'express'
import { env } from '../config/env.js'
import { all, batch, statement } from '../db/client.js'
import { errorHandler, notFound } from '../middleware/errorHandler.js'
import { addNotifications } from '../models/Notification.js'
import { clearUserCache } from '../models/User.js'
import { clearSnapshotCache, replaceSnapshot } from '../store/snapshotStore.js'

export const internalRouter = Router()

internalRouter.use((req, res, next) => {
  const given = Buffer.from(String(req.headers.authorization || ''))
  const wanted = Buffer.from(`Bearer ${env.internalSecret}`)
  if (!env.internalSecret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) return res.status(401).json({ error: 'Not allowed.' })
  next()
})
internalRouter.use(express.json({ limit: '50mb' }))

const UPSERT_AUTH = 'INSERT INTO whatsapp_auth (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'

// ---- WhatsApp login data ----
internalRouter.get('/whatsapp-auth', async (req, res) => {
  const prefix = String(req.query.prefix || '')
  if (prefix) return res.json({ rows: await all('SELECT key, value FROM whatsapp_auth WHERE substr(key, 1, length(?)) = ?', prefix, prefix) })
  res.json({ keys: (await all("SELECT key FROM whatsapp_auth WHERE key LIKE '%:creds'")).map((row) => row.key) })
})

internalRouter.post('/whatsapp-auth', async (req, res) => {
  const { set = [], remove = [], clearPrefix = '' } = req.body || {}
  const statements = []
  if (clearPrefix) statements.push(statement('DELETE FROM whatsapp_auth WHERE substr(key, 1, length(?)) = ?', clearPrefix, clearPrefix))
  if (remove.length) statements.push(statement('DELETE FROM whatsapp_auth WHERE key IN (SELECT value FROM json_each(?))', JSON.stringify(remove)))
  statements.push(...set.map(({ key, value }) => statement(UPSERT_AUTH, key, value)))
  await batch(statements)
  res.json({ ok: true })
})

// ---- One-time copy from MongoDB. Off unless IMPORT_ENABLED is set. ----
internalRouter.post('/import/:part', async (req, res, next) => {
  if (!env.importEnabled) return next()
  const { rows = [], snapshot, reset } = req.body || {}
  const { part } = req.params
  if (part === 'snapshot') {
    clearSnapshotCache()
    await replaceSnapshot(snapshot)
  } else if (part === 'users') {
    const now = new Date().toISOString()
    await batch([
      statement('DELETE FROM users'),
      ...rows.map((user) => statement(
        'INSERT INTO users (id, name, email, password_hash, role, active, permissions, notification_preferences, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        user._id, user.name, user.email, user.passwordHash, user.role, user.active === false ? 0 : 1,
        JSON.stringify(user.permissions || {}), JSON.stringify(user.notificationPreferences || {}), user.createdAt || now, user.updatedAt || now,
      )),
    ])
    clearUserCache()
  } else if (part === 'notifications') {
    if (reset) await batch([statement('DELETE FROM notifications')])
    await addNotifications(rows)
  } else if (part === 'whatsapp-auth') {
    await batch([...(reset ? [statement('DELETE FROM whatsapp_auth')] : []), ...rows.map(({ key, value }) => statement(UPSERT_AUTH, key, value))])
  } else return next()
  res.json({ ok: true })
})

internalRouter.use(notFound)
internalRouter.use(errorHandler)
