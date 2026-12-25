import { Router } from 'express'
import { countNotifications, findNotifications, updateNotifications } from '../models/Notification.js'
import { findUserById, saveUser } from '../models/User.js'
import { requirePermission } from '../middleware/auth.js'
import { asyncHandler } from '../middleware/errorHandler.js'
import { send } from './helpers.js'

export const notificationsRouter = Router()
notificationsRouter.use((req, res, next) => requirePermission('notifications', req.method === 'GET' ? 'view' : 'manage')(req, res, next))
const categories = ['sales', 'stock', 'payments', 'cheques', 'warnings', 'activity']
const mandatoryCategories = new Set(['cheques', 'warnings'])
const timezone = process.env.BUSINESS_TIMEZONE || 'Asia/Karachi'

function dateKey(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(date)
}

function shiftDate(value, amount) {
  const date = new Date(`${value}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + amount)
  return date.toISOString().slice(0, 10)
}

function businessMidnight(value) {
  const instant = new Date(`${value}T00:00:00.000Z`)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant).reduce((result, part) => ({ ...result, [part.type]: part.value }), {})
  const represented = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second))
  return new Date(instant.getTime() - (represented - instant.getTime()))
}

notificationsRouter.get('/', asyncHandler(async (req, res) => {
  const recipientId = String(req.user._id)
  const now = new Date()
  const today = dateKey(now)
  const tomorrow = shiftDate(today, 1)
  const yesterday = shiftDate(today, -1)
  const filter = String(req.query.filter || 'all')
  if (!['all', 'today', 'tomorrow', 'yesterday', 'upcoming', 'unread', 'history'].includes(filter)) return res.status(400).json({ error: 'Unknown notification filter.' })
  const conditions = ['recipient_id = ?', 'archived_at IS NULL']
  const params = [recipientId]
  const where = (condition, ...values) => {
    conditions.push(condition)
    params.push(...values.map((value) => value instanceof Date ? value.toISOString() : value))
  }
  const onDay = (column, day) => where(`${column} >= ? AND ${column} < ?`, businessMidnight(day), businessMidnight(shiftDate(day, 1)))
  const dateRange = Boolean(req.query.from || req.query.to)
  if (filter === 'tomorrow') {
    where('delivered_at IS NULL')
    onDay('scheduled_at', tomorrow)
  } else if (filter === 'upcoming') {
    where('delivered_at IS NULL')
    where('scheduled_at > ?', now)
  } else {
    where('delivered_at IS NOT NULL')
    if (filter === 'unread') where('read_at IS NULL')
    // A chosen date range replaces the range of the tab, as it always has.
    if (filter === 'today' && !dateRange) onDay('created_at', today)
    if (filter === 'yesterday' && !dateRange) onDay('created_at', yesterday)
    if (filter === 'history' && !dateRange) where('created_at < ?', businessMidnight(yesterday))
  }
  if (req.query.from) where('created_at >= ?', businessMidnight(String(req.query.from)))
  if (req.query.to) where('created_at < ?', businessMidnight(shiftDate(String(req.query.to), 1)))
  if (req.query.search) {
    const term = String(req.query.search).slice(0, 120)
    where('(instr(lower(title), lower(?)) > 0 OR instr(lower(message), lower(?)) > 0)', term, term)
  }
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 30))
  if (req.query.cursor) where('created_at < ?', new Date(req.query.cursor))
  const query = conditions.join(' AND ')
  const [rows, unreadCount, total] = await Promise.all([
    findNotifications(query, params, { limit: limit + 1 }),
    countNotifications('recipient_id = ? AND archived_at IS NULL AND delivered_at IS NOT NULL AND read_at IS NULL', [recipientId]),
    countNotifications(query, params),
  ])
  const hasMore = rows.length > limit
  if (hasMore) rows.pop()
  send(res, {
    notifications: rows,
    unreadCount,
    total,
    nextCursor: hasMore ? rows.at(-1).createdAt : null,
    preferences: req.user.notificationPreferences || {},
  })
}))

notificationsRouter.patch('/:id', asyncHandler(async (req, res) => {
  const changes = {}
  if (req.body?.status === 'read') changes.readAt = new Date()
  else if (req.body?.status === 'unread') changes.readAt = null
  else if (req.body?.status === 'archive') changes.archivedAt = new Date()
  else return res.status(400).json({ error: 'Choose read, unread, or archive.' })
  const scope = [req.params.id, String(req.user._id)]
  await updateNotifications(changes, 'id = ? AND recipient_id = ?', scope)
  const [notification] = await findNotifications('id = ? AND recipient_id = ?', scope)
  if (!notification) return res.status(404).json({ error: 'Notification could not be found.' })
  send(res, notification)
}))

notificationsRouter.post('/bulk', asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 100).map(String) : []
  const action = req.body?.action
  const changes = action === 'read' ? { readAt: new Date() } : action === 'archive' ? { archivedAt: new Date() } : null
  if (!changes || (!ids.length && action !== 'read')) return res.status(400).json({ error: 'Choose notification IDs and a valid bulk action.' })
  let where = 'recipient_id = ? AND archived_at IS NULL'
  const params = [String(req.user._id)]
  if (ids.length) { where += ' AND id IN (SELECT value FROM json_each(?))'; params.push(JSON.stringify(ids)) }
  if (action === 'read') where += ' AND delivered_at IS NOT NULL'
  send(res, { updated: await updateNotifications(changes, where, params) })
}))

notificationsRouter.patch('/preferences/categories', asyncHandler(async (req, res) => {
  const updates = req.body?.preferences
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) return res.status(400).json({ error: 'Notification preferences are required.' })
  const sanitized = Object.fromEntries(categories
    .filter((category) => !mandatoryCategories.has(category) && typeof updates[category] === 'boolean')
    .map((category) => [category, updates[category]]))
  if (typeof updates.sound === 'boolean') sanitized.sound = updates.sound
  const user = await findUserById(req.user._id)
  user.notificationPreferences = { ...(user.notificationPreferences || {}), ...sanitized }
  await saveUser(user)
  send(res, user?.notificationPreferences || {})
}))
