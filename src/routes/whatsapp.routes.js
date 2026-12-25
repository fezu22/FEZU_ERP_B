import express from 'express'
import { whatsappService } from '../whatsapp/whatsappService.js'

export const whatsappRouter = express.Router()

for (const [method, path, action] of [['get', 'status', 'getStatus'], ['post', 'link', 'link'], ['post', 'disconnect', 'disconnect']]) {
  whatsappRouter[method](`/${path}`, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ connection: await whatsappService[action](req.user._id) })
  })
}

whatsappRouter.post('/send', async (req, res) => {
  const { to, text } = req.body || {}
  if (!to || !text) return res.status(400).json({ error: 'Both "to" and "text" are required.' })
  try {
    await whatsappService.sendTextMessage(req.user._id, to, text)
    return res.json({ success: true })
  } catch (error) {
    const status = /not connected/i.test(error.message) ? 503 : /valid/i.test(error.message) ? 400 : 502
    return res.status(status).json({ error: error.message })
  }
})
