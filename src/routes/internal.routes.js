import { timingSafeEqual } from 'node:crypto'
import express, { Router } from 'express'
import { env } from '../config/env.js'
import { all, batch, statement } from '../db/client.js'
import { errorHandler, notFound } from '../middleware/errorHandler.js'
import { whatsappService } from '../whatsapp/whatsappService.js'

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

internalRouter.get('/whatsapp-status', (_req, res) => res.json(whatsappService.diagnostics()))

internalRouter.use(notFound)
internalRouter.use(errorHandler)
