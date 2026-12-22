import express from 'express'
import { whatsappService } from '../services/whatsappService.js'

export const whatsappRouter = express.Router()

whatsappRouter.get('/status', async (req, res) => {
  try {
    const status = await whatsappService.getStatus(req.user.id)
    res.setHeader('Cache-Control', 'no-store')
    return res.json({ connection: status })
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Could not get WhatsApp status.' })
  }
})

whatsappRouter.post('/link', async (req, res) => {
  try {
    const connection = await whatsappService.link(req.user.id)
    res.setHeader('Cache-Control', 'no-store')
    return res.json({ connection })
  } catch (err) {
    return res.status(503).json({ error: err.message || 'Could not start WhatsApp linking.' })
  }
})

whatsappRouter.post('/disconnect', async (req, res) => {
  try {
    const connection = await whatsappService.disconnect(req.user.id)
    return res.json({ connection })
  } catch (err) {
    return res.status(500).json({ error: 'Could not disconnect WhatsApp session.' })
  }
})

whatsappRouter.post('/send', async (req, res) => {
  try {
    const { to, text } = req.body || {}
    if (!to || !text) return res.status(400).json({ error: 'Both "to" and "text" are required.' })
    await whatsappService.sendTextMessage(req.user.id, to, text)
    return res.json({ success: true })
  } catch (err) {
    const status = /not connected/i.test(err.message) ? 503 : /valid/i.test(err.message) ? 400 : 502
    return res.status(status).json({ error: err.message })
  }
})
