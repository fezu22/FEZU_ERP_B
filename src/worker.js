import { createServer } from 'node:http'
import { handleAsNodeRequest } from 'cloudflare:node'
import { DurableObject } from 'cloudflare:workers'
import { createApp } from './app.js'
import { setWorkerHooks } from './background.js'
import { setDatabase } from './db/client.js'
import { deliverDueNotifications } from './domain/notifications.js'
import urduBold from './whatsapp/fonts/NotoNaskhArabic-Bold.ttf'
import urduRegular from './whatsapp/fonts/NotoNaskhArabic-Regular.ttf'
import { setUrduFonts } from './whatsapp/notify.js'
import { whatsappService } from './whatsapp/whatsappService.js'

const PORT = 8080
// Cloudflare stops an instance after 70 seconds without requests. An alarm counts as one.
const AWAKE_INTERVAL = 45_000

setUrduFonts(urduRegular, urduBold)
createServer(createApp()).listen(PORT)

// All requests go through this single instance. Saves therefore run one after another, and the
// data stays in memory next to the code instead of being read again for every request. The
// WhatsApp connection lives here too: a second instance that is always on would not fit in the
// free plan.
export class ShopApi extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    setDatabase(env.DB)
    const stayAwake = async (delay) => {
      if (await ctx.storage.getAlarm() === null) await ctx.storage.setAlarm(Date.now() + delay)
    }
    setWorkerHooks({
      keepAlive: (promise) => ctx.waitUntil(promise),
      stayAwake: () => ctx.waitUntil(stayAwake(AWAKE_INTERVAL)),
    })
    ctx.blockConcurrencyWhile(() => stayAwake(1000))
  }

  fetch(request) {
    return handleAsNodeRequest(PORT, request)
  }

  // Reconnects WhatsApp after a restart, and keeps the instance running while it is linked.
  async alarm() {
    let linked = true
    try {
      linked = await whatsappService.keepConnected()
    } catch (error) {
      console.error('WhatsApp check failed:', error.message)
    }
    if (linked) await this.ctx.storage.setAlarm(Date.now() + AWAKE_INTERVAL)
  }

  deliverNotifications() {
    return deliverDueNotifications()
  }
}

// The location hint applies the first time the instance is created: near the shop in Pakistan.
const shop = (env) => env.SHOP.get(env.SHOP.idFromName('shop'), { locationHint: 'apac' })

export default {
  fetch: (request, env) => shop(env).fetch(request),
  scheduled: (_event, env, ctx) => ctx.waitUntil(shop(env).deliverNotifications()),
}
