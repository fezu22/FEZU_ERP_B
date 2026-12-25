import { all, batch, first, run, statement } from '../db/client.js'

const COLUMNS = {
  _id: 'id', eventKey: 'event_key', recipientId: 'recipient_id', actorId: 'actor_id', actorName: 'actor_name',
  title: 'title', message: 'message', category: 'category', priority: 'priority', permission: 'permission',
  state: 'state', relatedType: 'related_type', relatedId: 'related_id', createdAt: 'created_at',
  scheduledAt: 'scheduled_at', deliveredAt: 'delivered_at', readAt: 'read_at', archivedAt: 'archived_at',
}
const DEFAULTS = { actorName: '', priority: 'normal', state: '', relatedType: '', relatedId: '' }
const FIELDS = Object.keys(COLUMNS)
const INSERT = `INSERT INTO notifications (${Object.values(COLUMNS).join(', ')}) VALUES (${FIELDS.map(() => '?').join(', ')}) ON CONFLICT DO NOTHING`

const toValue = (value) => value instanceof Date ? value.toISOString() : value ?? null
const fromRow = (row) => row && Object.fromEntries(FIELDS.map((field) => [field, row[COLUMNS[field]]]))

// A notification that already exists for the same person and event is left alone.
export async function addNotifications(notifications) {
  await batch(notifications.map((entry) => {
    const row = { ...DEFAULTS, ...entry, _id: entry._id || crypto.randomUUID() }
    return statement(INSERT, ...FIELDS.map((field) => toValue(row[field])))
  }))
}

export async function findNotifications(where, params, { orderBy = 'created_at DESC, id DESC', limit = -1 } = {}) {
  return (await all(`SELECT * FROM notifications WHERE ${where} ORDER BY ${orderBy} LIMIT ?`, ...params, limit)).map(fromRow)
}

export async function countNotifications(where, params) {
  return (await first(`SELECT count(*) AS total FROM notifications WHERE ${where}`, ...params)).total
}

export async function updateNotifications(changes, where, params) {
  const fields = Object.keys(changes)
  return run(
    `UPDATE notifications SET ${fields.map((field) => `${COLUMNS[field]} = ?`).join(', ')} WHERE ${where}`,
    ...fields.map((field) => toValue(changes[field])),
    ...params.map(toValue),
  )
}
