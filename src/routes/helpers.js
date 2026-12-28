import { runInBackground } from '../background.js'
import { createActivityNotifications, createStockLevelNotifications } from '../domain/notifications.js'
import { asyncHandler } from '../middleware/errorHandler.js'
import { sendCustomerWhatsAppNotification } from '../whatsapp/notify.js'
import { getSnapshot, runCommand } from '../store/snapshotStore.js'

export function send(res, data, status = 200) {
  res.status(status).json({ data })
}

export function mutate(command, { status = 201, input } = {}) {
  return asyncHandler(async (req, res) => {
    const payload = input ? input(req) : req.body || {}
    let unchanged = false
    let data
    const record = await runCommand(command, payload, req.user, { onUnchanged: () => { unchanged = true }, onSaved: (before, after) => { data = { before, after } } })
    if (unchanged) return send(res, record, status)
    // The record is saved. Nobody at the counter has to wait for the alerts that follow it.
    runInBackground('WhatsApp notification', () => sendCustomerWhatsAppNotification(command, record, req.user, data))
    runInBackground('Activity notification', async () => {
      await createActivityNotifications(command, record, req.user)
      await createStockLevelNotifications(command, record, req.user)
    })
    send(res, record, status)
  })
}

export const readSnapshot = asyncHandler(async (req, res, next) => {
  req.database = await getSnapshot()
  next()
})
