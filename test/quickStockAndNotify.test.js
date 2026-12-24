import assert from 'node:assert/strict'
import test from 'node:test'
import { createEmptyDatabase, createSale, receivePurchase, runDatabaseCommand } from '../src/domain/businessLogic.js'
import { receivedPayments } from '../src/services/whatsappNotify.js'

const receive = (database, quantity, date) => receivePurchase(database, { date, items: [{ productName: 'Suits', articleNumber: '', quantity, unitCost: 100, batchNumber: `QUICK-${date}` }], payments: {} }).database
const bulk = (quantity, price = 200) => ({ bulkItem: true, name: 'Suits', code: '', quantity, price })
const sell = (database, items) => createSale(database, { items, payments: { cash: items.reduce((sum, item) => sum + item.quantity * item.price, 0) } })

test('Quick deliveries add to the existing suits, on the same day or a later one', () => {
  let database = receive(createEmptyDatabase(), 2, '2026-12-23')
  database = receive(database, 2000, '2026-12-24')
  assert.equal(database.products.length, 1)
  assert.equal(database.products[0].stockQuantity, 2002)
  assert.equal(receive(database, 3, '2026-12-24').products[0].stockQuantity, 2005)
})

test('A total amount bill reduces suit stock and still saves when stock is short', () => {
  const database = receive(createEmptyDatabase(), 10, '2026-12-24')
  assert.equal(sell(database, [bulk(4)]).database.products[0].stockQuantity, 6)
  const short = sell(database, [bulk(50)])
  assert.equal(short.record.total, 10000)
  assert.equal(short.database.products[0].stockQuantity, 10)
  assert.equal(sell(database, [bulk(6), bulk(6, 300)]).database.products[0].stockQuantity, 4)
})

test('Single, bulk and installment payments each yield the customer payments to announce', () => {
  const database = createEmptyDatabase()
  database.customers = [{ id: 'a', name: 'A', balance: 500 }, { id: 'b', name: 'B', balance: 500 }]
  const one = runDatabaseCommand(database, 'account-payment', { accountType: 'customer', accountId: 'a', amount: 50 })
  assert.deepEqual(receivedPayments('account-payment', one.record, one.database).map((p) => [p.customerId, p.amount]), [['a', 50]])
  const all = runDatabaseCommand(database, 'bulk-recovery', { items: [{ accountId: 'a', amount: 100 }, { accountId: 'b', amount: 200 }] })
  assert.deepEqual(receivedPayments('bulk-recovery', all.record, all.database).map((p) => [p.customerId, p.amount]), [['a', 100], ['b', 200]])
  const plan = runDatabaseCommand(database, 'create-installment', { customerId: 'a', totalAmount: 300, installmentCount: 3 })
  const paid = runDatabaseCommand(plan.database, 'installment-payment', { installmentId: plan.record.id, amount: 100 })
  assert.deepEqual(receivedPayments('installment-payment', paid.record, paid.database).map((p) => [p.customerId, p.amount]), [['a', 100]])
})

test('A total amount that does not divide evenly is fully paid by that amount', () => {
  for (const [quantity, amount] of [[7, 7500], [11, 25000], [3, 10000]]) {
    const { record } = createSale(createEmptyDatabase(), { items: [bulk(quantity, amount / quantity)], payments: { cash: amount } })
    assert.deepEqual([record.total, record.due, record.status], [amount, 0, 'paid'])
  }
})

test('Bulk suits are never blocked by stock when sold from an old draft, held or edited', () => {
  const database = receive(createEmptyDatabase(), 2, '2026-12-24')
  const old = createSale(database, { items: [{ name: 'Suits', code: 'Suits', quantity: 50, price: 100 }], payments: { cash: 5000 } })
  assert.equal(old.record.total, 5000)
  const edited = runDatabaseCommand(old.database, 'update-sale-bill', { saleId: old.record.id, items: [{ lineId: old.record.items[0].lineId, quantity: 60, price: 100 }, bulk(5, 100)], payments: { cash: 6500 } })
  assert.equal(edited.record.total, 6500)
  assert.equal(edited.database.products[0].stockQuantity, 2)
  const held = runDatabaseCommand(database, 'hold-order', { items: [bulk(50)] })
  assert.equal(held.database.products[0].reservedQuantity, 0)
  const released = runDatabaseCommand(held.database, 'release-held-order', { heldId: held.record.id })
  assert.equal(released.database.products[0].reservedQuantity, 0)
})
