import { createServer } from 'node:http'
import { handleAsNodeRequest } from 'cloudflare:node'
import { DurableObject } from 'cloudflare:workers'
import { createApp } from './app.js'
import { setKeepAlive } from './background.js'
import { setDatabase } from './db/client.js'
import { deliverDueNotifications } from './domain/notifications.js'

const PORT = 8080
createServer(createApp()).listen(PORT)

// All requests go through this single instance. Saves therefore run one after another, and the
// data stays in memory next to the code instead of being read again for every request.
export class ShopApi extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    setDatabase(env.DB)
    setKeepAlive((promise) => ctx.waitUntil(promise))
  }

  fetch(request) {
    return handleAsNodeRequest(PORT, request)
  }

  deliverNotifications() {
    return deliverDueNotifications()
  }
}

// The location hint applies the first time the instance is created: near the shop in Pakistan.
const shop = (env) => env.SHOP.get(env.SHOP.idFromName('shop'), { locationHint: 'apac' })

export default {
  fetch(request, env) {
    // The WhatsApp login changes often and needs none of the shop data in memory.
    if (new URL(request.url).pathname === '/internal/whatsapp-auth') {
      setDatabase(env.DB)
      return handleAsNodeRequest(PORT, request)
    }
    return shop(env).fetch(request)
  },
  scheduled: (_event, env, ctx) => ctx.waitUntil(shop(env).deliverNotifications()),
}
