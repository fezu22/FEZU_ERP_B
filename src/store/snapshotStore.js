import { all, batch, statement } from '../db/client.js'
import { createEmptyDatabase, runDatabaseCommand } from '../domain/businessLogic.js'
import { ARRAY_COLLECTIONS, OBJECT_KEYS, tableFor } from '../models/documents.js'

// The API runs as one instance, so this copy of the data is the current one. `stored` remembers
// what each saved row looks like, which lets a save write only the rows that changed.
let cache = null
let stored = null
let loading = null
let queue = Promise.resolve()

export function clearSnapshotCache() {
  cache = null
  stored = null
}

async function loadSnapshot() {
  const empty = createEmptyDatabase()
  const snapshot = { ...empty }
  const rowsByKey = { meta: new Map() }
  const results = await batch([
    ...ARRAY_COLLECTIONS.map((name) => statement(`SELECT id, seq, doc FROM ${tableFor(name)} ORDER BY seq`)),
    statement('SELECT id, value FROM meta'),
  ])
  ARRAY_COLLECTIONS.forEach((name, index) => {
    const rows = results[index].results
    rowsByKey[name] = new Map(rows.map((row) => [row.id, { seq: row.seq, doc: row.doc }]))
    snapshot[name] = rows.map((row) => JSON.parse(row.doc))
  })
  for (const row of results.at(-1).results) {
    rowsByKey.meta.set(row.id, row.value)
    if (OBJECT_KEYS.includes(row.id)) snapshot[row.id] = JSON.parse(row.value) || empty[row.id]
  }
  snapshot.version = empty.version
  cache = snapshot
  stored = rowsByKey
  return snapshot
}

export async function getSnapshot() {
  if (cache) return cache
  loading ||= loadSnapshot().finally(() => { loading = null })
  return loading
}

// New records are added at the start or the end of a list, so existing rows keep their place.
// Only a list whose existing rows were reordered is numbered again.
function assignPositions(ids, previous) {
  const positions = ids.map((id) => previous.get(id)?.seq)
  const known = positions.filter((seq) => seq !== undefined)
  if (known.some((seq, index) => index && seq <= known[index - 1])) return ids.map((_id, index) => index)
  let index = 0
  while (index < positions.length) {
    if (positions[index] !== undefined) { index += 1; continue }
    let end = index
    while (end < positions.length && positions[end] === undefined) end += 1
    const before = positions[index - 1]
    const after = positions[end]
    const count = end - index
    for (let step = 0; step < count; step += 1) {
      positions[index + step] = before === undefined
        ? (after ?? count) - count + step
        : after === undefined ? before + step + 1 : before + (after - before) * (step + 1) / (count + 1)
    }
    index = end
  }
  if (positions.some((seq, position) => position && seq <= positions[position - 1])) return ids.map((_id, position) => position)
  return positions
}

async function persistSnapshot(snapshot) {
  if (!stored) await getSnapshot()
  const batches = new Set()
  for (const purchase of snapshot.purchases || []) {
    if (!purchase.batchNumber) continue
    if (batches.has(purchase.batchNumber)) throw new Error('This receiving Batch Number already exists.')
    batches.add(purchase.batchNumber)
  }
  const removals = []
  const writes = []
  const nextStored = { meta: new Map(stored.meta) }
  for (const name of ARRAY_COLLECTIONS) {
    const table = tableFor(name)
    const previous = stored[name]
    const rows = snapshot[name] || []
    const ids = rows.map((row) => String(row.id ?? ''))
    if (ids.some((id) => !id)) throw new Error(`A record in ${name} has no id.`)
    if (new Set(ids).size !== ids.length) throw new Error(`Two records in ${name} have the same id.`)
    const positions = assignPositions(ids, previous)
    const next = new Map()
    rows.forEach((row, index) => {
      const id = ids[index]
      const doc = JSON.stringify(row)
      const seq = positions[index]
      next.set(id, { seq, doc })
      const old = previous.get(id)
      if (old?.doc === doc && old.seq === seq) return
      writes.push(statement(`INSERT INTO ${table} (id, seq, doc) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET seq = excluded.seq, doc = excluded.doc`, id, seq, doc))
    })
    const removed = [...previous.keys()].filter((id) => !next.has(id))
    if (removed.length) removals.push(statement(`DELETE FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`, JSON.stringify(removed)))
    nextStored[name] = next
  }
  for (const key of OBJECT_KEYS) {
    const value = JSON.stringify(snapshot[key] || {})
    if (stored.meta.get(key) === value) continue
    nextStored.meta.set(key, value)
    writes.push(statement('INSERT INTO meta (id, value) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET value = excluded.value', key, value))
  }
  try {
    await batch([...removals, ...writes])
  } catch (error) {
    // The answer may have been lost after the save went through, so read the data again.
    clearSnapshotCache()
    throw error
  }
  cache = snapshot
  stored = nextStored
}

export function withLock(work) {
  const run = queue.then(work, work)
  queue = run.then(() => undefined, () => undefined)
  return run
}

function describeAuditType(type, description = '') {
  const value = `${type} ${description}`.toLowerCase()
  const module = value.includes('sale') ? 'Sales'
    : value.includes('purchase') || value.includes('receiv') ? 'Purchases'
      : value.includes('stock') || value.includes('product') ? 'Stock'
        : value.includes('supplier') ? 'Suppliers'
          : value.includes('customer') || value.includes('return') ? 'Customers / Returns'
            : value.includes('cheque') ? 'Cheques'
              : value.includes('daily') || value.includes('closing') ? 'Daily Open & Closing'
                : value.includes('bank') || value.includes('finance') || value.includes('payment') || value.includes('expense') ? 'Payments & Finance'
                  : value.includes('user') || value.includes('permission') ? 'Users & Permissions'
                    : value.includes('setting') ? 'Settings'
                      : value.includes('notification') ? 'Notifications'
                        : 'General'
  const action = /delet|remov|discard|cancel/.test(value) ? 'Deleted'
    : /updat|edit|correct|reschedul|status|mark|approv|clear|bounce/.test(value) ? 'Updated'
      : /login/.test(value) ? 'Login'
        : /logout|sign out/.test(value) ? 'Logout'
          : /creat|record|sav|receiv|held|added|created/.test(value) ? 'Created'
            : 'Activity'
  return { module, action }
}

// `onUnchanged` is called when the command had already been saved, as when a save is sent twice.
// `onSaved` gets the data before and after it.
export async function runCommand(command, input = {}, actor = null, { onUnchanged, onSaved } = {}) {
  return withLock(async () => {
    const current = await getSnapshot()
    const result = runDatabaseCommand(current, command, input, { actor })
    if (result.database === current) {
      onUnchanged?.()
      return result.record
    }
    if (actor && command !== 'restore-backup') {
      const previousIds = new Set((current.auditHistory || []).map((entry) => entry.id))
      result.database.auditHistory = result.database.auditHistory.map((entry) => {
        if (previousIds.has(entry.id) || entry.userId) return entry
        const { module, action } = describeAuditType(entry.type, entry.description)
        return { ...entry, module, action, userId: String(actor._id || actor.id || ''), userName: actor.name || '' }
      })
    }
    await persistSnapshot(result.database)
    onSaved?.(current, result.database)
    return result.record
  })
}

export async function appendAuditEntry({ type, referenceId = '', description, details = null }, actor = null) {
  return withLock(async () => {
    const current = await getSnapshot()
    const { module, action } = describeAuditType(type, description)
    const id = `audit-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`}`
    const entry = {
      id,
      type,
      module,
      action,
      referenceId,
      description,
      details,
      date: new Date().toISOString(),
      userId: String(actor?._id || actor?.id || ''),
      userName: actor?.name || '',
    }
    await persistSnapshot({ ...current, auditHistory: [...(current.auditHistory || []), entry] })
    return entry
  })
}

export async function replaceSnapshot(snapshot) {
  return withLock(async () => {
    await persistSnapshot(snapshot)
    return snapshot
  })
}
