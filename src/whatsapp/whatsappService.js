import { Boom } from '@hapi/boom'
import pino from 'pino'
import QRCode from 'qrcode'
import { keepWorkerAwake } from '../background.js'
import { formatWhatsAppJid } from '../utils/whatsappPhone.js'
import { listSavedWhatsAppUserIds, loadBaileys, useStoredAuthState } from './authState.js'

const sessions = new Map()
let linkedIds = null
const history = []

// Cloudflare does not keep every log line written between requests, so the last ones stay here.
function note(message) {
  console.log(message)
  history.push(`${new Date().toISOString()} ${message}`)
  if (history.length > 30) history.shift()
}

// SVG, because Cloudflare has nothing to draw a PNG with.
export const qrImage = async (text) => `data:image/svg+xml;base64,${Buffer.from(await QRCode.toString(text, { type: 'svg', width: 320 })).toString('base64')}`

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
    const { default: makeWASocket, DisconnectReason } = await loadBaileys()
    const auth = await useStoredAuthState(id)
    entry.auth = auth
    const sock = makeWASocket({
      auth: auth.state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      browser: ['FezuERP', 'Chrome', '1.0.0'],
      // The shop only sends messages. Old chats, groups and channels would only fill the memory.
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      shouldIgnoreJid: (jid) => /@(g\.us|broadcast|newsletter)$/.test(jid || ''),
    })
    entry.socket = sock
    sock.ev.on('creds.update', () => { void auth.saveCreds().catch((error) => console.error('WhatsApp credential save failed:', error.message)) })
    sock.ev.on('connection.update', async (update) => {
      if (sessions.get(id) !== entry) return
      if (update.qr) {
        try {
          entry.qrDataUrl = await qrImage(update.qr)
          if (sessions.get(id) === entry) { entry.status = 'qr_ready'; entry.error = null }
        } catch (error) {
          entry.status = 'connecting'; entry.error = 'Could not generate WhatsApp QR code.'
          console.error('WhatsApp QR generation failed:', error.message)
        }
      }
      if (update.connection === 'open') {
        entry.status = 'connected'; entry.qrDataUrl = null; entry.error = null
        note('WhatsApp connected')
        linkedIds?.add(id)
        keepWorkerAwake()
        entry.phoneNumber = String(sock.user?.id || '').split(':')[0].split('@')[0] || null
      }
      if (update.connection === 'close') {
        const code = new Boom(update.lastDisconnect?.error).output?.statusCode
        entry.socket = null; entry.qrDataUrl = null; entry.phoneNumber = null
        note(`WhatsApp connection closed (${code})`)
        if (code === DisconnectReason.loggedOut) {
          entry.status = 'not_linked'
          linkedIds?.delete(id)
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
    note(`WhatsApp initialization failed: ${error?.message || error}`)
  }
  return entry
}

async function loadLinkedIds() {
  if (linkedIds) return
  const linked = new Set()
  for (const id of await listSavedWhatsAppUserIds()) {
    if (isLinked((await useStoredAuthState(id)).state.creds)) linked.add(id)
  }
  linkedIds = linked
}

export const whatsappService = {
  diagnostics: () => ({ linked: linkedIds?.size ?? null, sessions: [...sessions.values()].map((entry) => ({ status: entry.status, error: entry.error })), history }),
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
      linkedIds?.delete(id)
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
  // The account whose phone sends a user's messages: their own when linked, otherwise the shop's.
  async senderFor(userId) {
    await loadLinkedIds()
    return linkedIds.has(userId) ? userId : [...linkedIds][0] || null
  },
  // Connects every linked account that is not connected. Returns whether there are any.
  async keepConnected() {
    await loadLinkedIds()
    for (const id of linkedIds) {
      if (!sessions.get(id)?.timer) await startSession(id)
    }
    return linkedIds.size > 0
  },
}
