// Stands in for the `ws` package on Cloudflare, where an outgoing WebSocket is opened with fetch.
// It has only what Baileys uses.
import { EventEmitter } from 'node:events'

export default class WebSocket extends EventEmitter {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3

  readyState = WebSocket.CONNECTING
  #socket = null

  constructor(url, { origin, headers, handshakeTimeout = 20_000 } = {}) {
    super()
    void this.#open(String(url).replace(/^ws/, 'http'), { ...headers, Origin: origin, Upgrade: 'websocket' }, handshakeTimeout)
  }

  async #open(url, headers, timeout) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('Opening the connection took too long.')), timeout)
    try {
      const response = await fetch(url, { headers, signal: controller.signal })
      const socket = response.webSocket
      if (!socket) throw new Error(`Unexpected server response: ${response.status}`)
      socket.binaryType = 'arraybuffer'
      socket.accept()
      if (this.readyState !== WebSocket.CONNECTING) return socket.close()
      this.#socket = socket
      socket.addEventListener('message', ({ data }) => this.emit('message', typeof data === 'string' ? data : Buffer.from(data)))
      socket.addEventListener('error', (event) => this.emit('error', event.error || new Error(event.message || 'Connection error')))
      socket.addEventListener('close', ({ code, reason }) => {
        try { socket.close() } catch { /* already closed */ }
        this.#closed(code, reason)
      })
      this.readyState = WebSocket.OPEN
      this.emit('open')
    } catch (error) {
      if (this.readyState === WebSocket.CLOSED) return
      this.emit('error', error)
      this.#closed(1006, '')
    } finally {
      clearTimeout(timer)
    }
  }

  #closed(code, reason) {
    if (this.readyState === WebSocket.CLOSED) return
    this.readyState = WebSocket.CLOSED
    this.emit('close', code, Buffer.from(reason || ''))
  }

  send(data, callback) {
    try {
      this.#socket.send(data)
      callback?.()
    } catch (error) {
      if (!callback) throw error
      callback(error)
    }
  }

  close(code = 1000, reason = '') {
    if (this.readyState >= WebSocket.CLOSING) return
    this.readyState = WebSocket.CLOSING
    try { this.#socket?.close(code, reason) } catch { /* already closed */ }
    // The other side may never answer, and Baileys waits for this event.
    queueMicrotask(() => this.#closed(code, reason))
  }
}
