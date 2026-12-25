import assert from 'node:assert/strict'
import test from 'node:test'
import { businessDateString, calculateAccountLedger } from '../src/domain/businessLogic.js'
import { createActivityNotifications, deliverDueNotifications } from '../src/domain/notifications.js'
import { countNotifications, findNotifications } from '../src/models/Notification.js'
import { createUser, findUserByEmail } from '../src/models/User.js'
import { appendAuditEntry, clearSnapshotCache, getSnapshot, replaceSnapshot, runCommand } from '../src/store/snapshotStore.js'
import { useTestDatabase } from './sqlDatabase.js'

const openDay = () => runCommand('daily-record', { type: 'opening', date: businessDateString(), amount: 0 })
const reload = () => { clearSnapshotCache(); return getSnapshot() }
const plain = (value) => JSON.parse(JSON.stringify(value))

test('Every kind of record reads back from SQL exactly as it was saved, in the same order', async () => {
  useTestDatabase()
  await openDay()
  await runCommand('create-tan-type', { name: 'Cotton' })
  const supplier = await runCommand('create-supplier', { name: 'Cotton Supplier', supplierCode: 'COT' })
  await runCommand('receive-purchase', {
    supplierId: supplier.id, date: '2026-10-27',
    items: [{ productType: 'tan', tanType: 'Cotton', tanName: 'Premium Cotton', quantity: 2, metersPerTan: 100, unitCost: 30000, salePrice: 32000 }],
    payments: { cash: 0, bank: 0, cheque: 0 },
  })
  const first = await runCommand('create-customer', { name: 'First', phone: '03001234567' })
  const second = await runCommand('create-customer', { name: 'Second', phone: '03007654321' })
  for (const customer of [first, second]) {
    await runCommand('create-sale', { customerId: customer.id, items: [{ bulkItem: true, name: 'Suits', code: '', quantity: 2, price: 500 }], payments: { cash: 200 } })
  }
  await appendAuditEntry({ type: 'login', description: 'Signed in' })
  const saved = plain(await getSnapshot())
  assert.deepEqual(plain(await reload()), saved)
  assert.deepEqual(saved.customers.map((entry) => entry.name), ['Second', 'First'])
  assert.equal(saved.products[0].metersPerTan, 100)
})

test('A save writes only the rows it changed and the new columns can be queried', async () => {
  const { sqlite, written } = useTestDatabase()
  await openDay()
  for (let index = 0; index < 30; index += 1) await runCommand('create-customer', { name: `Customer ${index}`, phone: `0300${1000000 + index}` })
  const customer = (await getSnapshot()).customers[10]
  written.length = 0
  await runCommand('create-sale', { customerId: customer.id, items: [{ bulkItem: true, name: 'Suits', code: '', quantity: 1, price: 900 }], payments: { cash: 0 } })
  assert.ok(written.length <= 6, written.join('\n'))
  assert.equal(sqlite.prepare('SELECT total FROM sales WHERE customer_id = ?').get(customer.id).total, 900)
  assert.equal(sqlite.prepare('SELECT balance FROM customers WHERE id = ?').get(customer.id).balance, 900)
})

test('Removed and reordered rows are stored, and a failed save changes nothing', async () => {
  useTestDatabase()
  const base = await getSnapshot()
  const row = (id) => ({ id, name: id })
  await replaceSnapshot({ ...base, categories: ['a', 'b', 'c', 'd'].map(row) })
  await replaceSnapshot({ ...base, categories: ['a', 'x', 'y', 'b', 'd', 'z'].map(row) })
  assert.deepEqual((await reload()).categories.map((entry) => entry.id), ['a', 'x', 'y', 'b', 'd', 'z'])
  await replaceSnapshot({ ...base, categories: ['z', 'a', 'n', 'x'].map(row) })
  assert.deepEqual((await reload()).categories.map((entry) => entry.id), ['z', 'a', 'n', 'x'])
  await assert.rejects(replaceSnapshot({ ...base, categories: [row('q'), row('q')] }), /same id/)
  await assert.rejects(replaceSnapshot({ ...base, categories: [], purchases: [{ id: '1', batchNumber: 'B' }, { id: '2', batchNumber: 'B' }] }), /already exists/)
  assert.deepEqual((await getSnapshot()).categories.map((entry) => entry.id), ['z', 'a', 'n', 'x'])
})

test('Users and notifications work from SQL and an event is announced once', async () => {
  useTestDatabase()
  const user = await createUser({ name: 'Owner', email: 'owner@example.com', passwordHash: 'x', role: 'admin' })
  await assert.rejects(createUser({ name: 'Copy', email: 'OWNER@example.com', passwordHash: 'x' }), /already exists/)
  assert.equal((await findUserByEmail('Owner@Example.com'))._id, user._id)
  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
  const cheque = { id: 'cheque-1', number: '77', amount: 500, status: 'Pending', expectedClearanceDate: day(5) }
  await replaceSnapshot({ ...await getSnapshot(), cheques: [cheque, { ...cheque, id: 'cheque-2', expectedClearanceDate: day(-5) }] })
  await createActivityNotifications('create-cheque', cheque, user)
  await deliverDueNotifications()
  await deliverDueNotifications()
  assert.equal(await countNotifications('event_key LIKE ?', ['cheque:%']), 3)
  const [overdue] = await findNotifications('event_key LIKE ?', ['%:overdue'])
  assert.ok(overdue.deliveredAt)
  await createActivityNotifications('cheque-status', { ...cheque, status: 'Cleared' }, user)
  assert.equal(await countNotifications("related_id = 'cheque-1' AND related_type = 'cheque-reminder' AND archived_at IS NULL", []), 0)
})

test('A balance entry changes what the customer owes once and stays in the ledger', async () => {
  useTestDatabase()
  const customer = await runCommand('create-customer', { name: 'Ledger', phone: '03001234567' })
  const entry = { customerId: customer.id, amount: 20000, direction: 'debit', date: '2026-12-25', reason: 'Old balance', idempotencyKey: 'one' }
  const saved = await runCommand('balance-adjustment', entry)
  assert.equal((await runCommand('balance-adjustment', entry)).id, saved.id)
  await runCommand('balance-adjustment', { ...entry, amount: 5000, direction: 'credit', idempotencyKey: 'two' })
  const database = await reload()
  assert.equal(database.customers[0].balance, 15000)
  const ledger = calculateAccountLedger(database, 'customer', customer.id)
  assert.equal(ledger.calculatedBalance, 15000)
  assert.deepEqual(ledger.entries.map((row) => row.reason), ['Old balance', 'Old balance'])
  for (const bad of [{ amount: 0 }, { direction: 'up' }, { reason: ' ' }, { customerId: 'none' }]) {
    await assert.rejects(runCommand('balance-adjustment', { ...entry, idempotencyKey: 'bad', ...bad }))
  }
})
