import { timingSafeEqual } from 'node:crypto'
import express from 'express'
import { sendCustomerWhatsAppNotification } from './notify.js'
import { whatsappService } from './whatsappService.js'

for (const name of ['API_URL', 'INTERNAL_SECRET']) {
  if (!process.env[name]) throw new Error(`${name} is missing.`)
}

const app = express()
app.disable('x-powered-by')
app.get('/health', (_req, res) => res.json({ status: 'ok' }))

app.use((req, res, next) => {
  const given = Buffer.from(String(req.headers.authorization || ''))
  const wanted = Buffer.from(`Bearer ${process.env.INTERNAL_SECRET}`)
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return res.status(401).json({ error: 'Not allowed.' })
  next()
})
app.use(express.json({ limit: '20mb' }))

// Two services must never use one WhatsApp login at the same time. A service that only copies
// data from MongoDB therefore starts with WHATSAPP_PAUSED=true and opens no connection.
const paused = process.env.WHATSAPP_PAUSED === 'true'
if (paused) app.use((_req, res) => res.status(503).json({ error: 'WhatsApp is paused while data is being moved.' }))

app.post('/status', async (req, res) => res.json({ connection: await whatsappService.getStatus(req.body.userId) }))
app.post('/link', async (req, res) => res.json({ connection: await whatsappService.link(req.body.userId) }))
app.post('/disconnect', async (req, res) => res.json({ connection: await whatsappService.disconnect(req.body.userId) }))
app.post('/send', async (req, res) => {
  try {
    await whatsappService.sendTextMessage(req.body.userId, req.body.to, req.body.text)
    res.json({ success: true })
  } catch (error) {
    res.status(/not connected/i.test(error.message) ? 503 : /valid/i.test(error.message) ? 400 : 502).json({ error: error.message })
  }
})
// Sending can take a while, so the API only waits until the job is accepted.
app.post('/notify', (req, res) => {
  void sendCustomerWhatsAppNotification(req.body)
  res.status(202).json({ accepted: true })
})
app.use((error, _req, res, _next) => {
  console.error(error.message)
  res.status(500).json({ error: error.message })
})

if (paused) {
  const { copyFromMongo } = await import('./copyFromMongo.js')
  copyFromMongo()
    .then((result) => console.log('Copied from MongoDB:', JSON.stringify(result)))
    .catch((error) => console.error('Copy from MongoDB failed:', error.message))
} else {
  whatsappService.restoreSavedSessions()
    .then((count) => console.log(`Restored ${count} WhatsApp session(s)`))
    .catch((error) => console.error('WhatsApp restore failed:', error.message))
}

const server = app.listen(process.env.PORT || 5100, () => console.log('WhatsApp service is running'))
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    whatsappService.shutdown().catch(() => {})
    server.close(() => process.exit(0))
  })
}
