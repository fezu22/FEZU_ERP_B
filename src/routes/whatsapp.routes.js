import express from 'express'
import { callWhatsApp } from '../services/whatsappClient.js'

export const whatsappRouter = express.Router()

const notLinked = (error) => ({ status: 'not_linked', connected: false, qrDataUrl: null, phoneNumber: null, error })

for (const [method, path] of [['get', 'status'], ['post', 'link'], ['post', 'disconnect']]) {
  whatsappRouter[method](`/${path}`, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    try {
      return res.json(await callWhatsApp(`/${path}`, { userId: req.user._id }))
    } catch (error) {
      if (path === 'status') return res.json({ connection: notLinked(error.message) })
      return res.status(503).json({ error: error.message })
    }
  })
}

whatsappRouter.post('/send', async (req, res) => {
  const { to, text } = req.body || {}
  if (!to || !text) return res.status(400).json({ error: 'Both "to" and "text" are required.' })
  try {
    return res.json(await callWhatsApp('/send', { userId: req.user._id, to, text }))
  } catch (error) {
    return res.status(error.status || 503).json({ error: error.message })
  }
})
