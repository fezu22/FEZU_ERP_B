import makeWASocket, { DisconnectReason } from '@whiskeysockets/baileys'
import { Boom } from '@hapi/boom'
import pino from 'pino'
import QRCode from 'qrcode'
import { useStoredAuthState, listSavedWhatsAppUserIds } from './authState.js'
import { formatWhatsAppJid } from '../src/utils/whatsappPhone.js'

const sessions = new Map()

// Linking by QR code fills in `account` but leaves `registered` false.
export const isLinked = (creds) => Boolean(creds.registered || creds.account)

function publicStatus(entry) {
  return {
    status: entry?.status || 'not_linked',
    connected: entry?.status === 'connected',
    qrDataUrl: entry?.status === 'qr_ready' ? entry.qrDataUrl : null,
    phoneNumber: entry?.phoneNumber || null,
    error: entry?.error || null,
  }
}

async function startSession(userId) {
  const id = String(userId || '')
  const current = sessions.get(id)
  if (current?.status === 'connected' || current?.status === 'connecting' || current?.status === 'qr_ready') return current
  const entry = { status: 'connecting', qrDataUrl: null, phoneNumber: null, error: null, socket: null, timer: null, auth: null, generation: (current?.generation || 0) + 1 }
  sessions.set(id, entry)
  try {
    const auth = await useStoredAuthState(id)
    entry.auth = auth
    const sock = makeWASocket({
      auth: auth.state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      browser: ['FezuERP', 'Chrome', '1.0.0'],
    })
    entry.socket = sock
    sock.ev.on('creds.update', () => { void auth.saveCreds().catch((error) => console.error('WhatsApp credential save failed:', error.message)) })
    sock.ev.on('connection.update', async (update) => {
      if (sessions.get(id) !== entry) return
      if (update.qr) {
        try {
          entry.qrDataUrl = await QRCode.toDataURL(update.qr)
          if (sessions.get(id) === entry) { entry.status = 'qr_ready'; entry.error = null }
        } catch (error) {
          entry.status = 'connecting'; entry.error = 'Could not generate WhatsApp QR code.'
          console.error('WhatsApp QR generation failed:', error.message)
        }
      }
      if (update.connection === 'open') {
        entry.status = 'connected'; entry.qrDataUrl = null; entry.error = null
        console.log('WhatsApp connected')
        entry.phoneNumber = String(sock.user?.id || '').split(':')[0].split('@')[0] || null
      }
      if (update.connection === 'close') {
        const code = new Boom(update.lastDisconnect?.error).output?.statusCode
        entry.socket = null; entry.qrDataUrl = null; entry.phoneNumber = null
        console.log(`WhatsApp connection closed (${code})`)
        if (code === DisconnectReason.loggedOut) {
          entry.status = 'not_linked'
          try { await auth.clearState() } catch (error) { console.error('WhatsApp auth cleanup failed:', error.message) }
        } else {
          entry.status = 'not_linked'
          if (!entry.timer) entry.timer = setTimeout(() => {
            entry.timer = null
            if (sessions.get(id) === entry) {
              sessions.delete(id)
              void startSession(id)
            }
          }, 3000)
        }
      }
    })
  } catch (error) {
    entry.status = 'not_linked'; entry.error = error?.message || 'Could not start WhatsApp connection.'
    console.error(`WhatsApp initialization failed for user ${id}:`, error?.message || error)
  }
  return entry
}

export const whatsappService = {
  async getStatus(userId) {
    const id = String(userId || '')
    let entry = sessions.get(id)
    if (!entry) {
      try {
        const auth = await useStoredAuthState(id)
        if (isLinked(auth.state.creds)) entry = await startSession(id)
      } catch (error) { return { ...publicStatus(null), error: error.message } }
    }
    return publicStatus(entry)
  },
  async link(userId) {
    try { return publicStatus(await startSession(userId)) }
    catch (error) { return { ...publicStatus(null), error: error?.message || 'Could not start WhatsApp linking.' } }
  },
  async disconnect(userId) {
    const id = String(userId || '')
    const entry = sessions.get(id)
    if (entry) {
      if (entry.timer) clearTimeout(entry.timer)
      sessions.delete(id)
      try { await entry.socket?.logout() } catch { try { entry.socket?.end(new Error('Disconnected by user')) } catch { /* already closed */ } }
      try { await entry.auth?.clearState() } catch (error) { console.error('WhatsApp auth cleanup failed:', error.message) }
    } else {
      try { await (await useStoredAuthState(id)).clearState() } catch (error) { console.error('WhatsApp auth cleanup failed:', error.message) }
    }
    return publicStatus(null)
  },
  async ensureConnected(userId) {
    const id = String(userId || '')
    let entry = sessions.get(id)
    if (!entry || (entry.status !== 'connected' && entry.status !== 'connecting')) {
      try {
        const auth = await useStoredAuthState(id)
        if (isLinked(auth.state.creds)) {
          console.log(`[WhatsApp] Auto-restoring session for user ${id}`)
          entry = await startSession(id)
        }
      } catch (err) { console.error('[WhatsApp] Auto-restore error:', err.message) }
    }
    if (entry && entry.status !== 'connected') {
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 500))
        entry = sessions.get(id)
        if (entry?.status === 'connected') break
      }
    }
    if (entry?.status !== 'connected' || !entry.socket) throw new Error('WhatsApp is not connected. Link WhatsApp in Settings first.')
    return entry
  },
  async sendTextMessage(userId, to, text) {
    const entry = await this.ensureConnected(userId)
    const jid = formatWhatsAppJid(to)
    if (!jid) throw new Error('A valid WhatsApp recipient number is required.')
    return entry.socket.sendMessage(jid, { text: String(text || '') })
  },
  async sendDocument(userId, to, buffer, fileName, caption) {
    const entry = await this.ensureConnected(userId)
    const jid = formatWhatsAppJid(to)
    if (!jid) throw new Error('A valid WhatsApp recipient number is required.')
    return entry.socket.sendMessage(jid, { document: buffer, mimetype: 'application/pdf', fileName: String(fileName || 'document.pdf'), caption: caption ? String(caption) : undefined })
  },
  async restoreSavedSessions() {
    let count = 0
    let ids = []
    try { ids = await listSavedWhatsAppUserIds() } catch (error) { console.error('Could not inspect saved WhatsApp sessions:', error.message); return 0 }
    for (const id of ids) {
      try {
        const auth = await useStoredAuthState(id)
        if (!isLinked(auth.state.creds)) continue
        await startSession(id); count += 1
      } catch (error) { console.error(`WhatsApp restore failed for user ${id}:`, error.message) }
    }
    return count
  },
  async shutdown() {
    for (const [id, entry] of sessions) {
      if (entry.timer) clearTimeout(entry.timer)
      sessions.delete(id)
      try { entry.socket?.end(new Error('Server shutting down')) } catch { /* already closed */ }
    }
  },
}
