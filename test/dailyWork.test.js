import assert from 'node:assert/strict'
import test from 'node:test'
import { businessDateString, calculateAccountLedger, calculateDailyClosing, createEmptyDatabase, runDatabaseCommand } from '../src/domain/businessLogic.js'

const start = () => ({
  ...createEmptyDatabase(),
  products: [{ id: 'p1', name: 'Lawn', code: 'L1', stockQuantity: 20, reservedQuantity: 0, defectiveQuantity: 0, averageCost: 100, salePrice: 200, active: true }],
  customers: [{ id: 'c1', name: 'Ali', phone: '03001234567', balance: 0, active: true }],
  suppliers: [{ id: 's1', name: 'Mill', supplierCode: 'ML', balance: 0, active: true }],
})
const run = (state, command, input) => {
  const result = runDatabaseCommand(state.db, command, input)
  state.db = result.database
  return result.record
}
const bill = (extra = {}) => ({ items: [{ productId: 'p1', quantity: 2, price: 200 }], payments: {}, ...extra })
const balance = (state, id) => state.db.customers.find((entry) => entry.id === id).balance
const ledgerMatches = (state, type, id) => {
  const ledger = calculateAccountLedger(state.db, type, id)
  assert.equal(ledger.calculatedBalance, ledger.storedBalance)
}

test('A bill needs no opening, takes an old date and refuses a future or broken one', () => {
  const state = { db: start() }
  assert.equal(run(state, 'create-sale', bill({ payments: { cash: 400 }, date: '2026-01-05' })).date, '2026-01-05')
  assert.equal(state.db.payments[0].date, '2026-01-05')
  assert.equal(run(state, 'create-sale', bill({ payments: { cash: 400 } })).date, businessDateString())
  assert.throws(() => run(state, 'create-sale', bill({ date: '2999-01-01', payments: { cash: 400 } })), /future/)
  assert.throws(() => run(state, 'create-sale', bill({ date: 'hello', payments: { cash: 400 } })), /valid date/)
  assert.equal(run(state, 'daily-record', { type: 'closing', date: '2026-01-31', amount: 0, counted: 0 }).type, 'closing')
})

test('A typed walk-in name becomes one customer and is reused', () => {
  const state = { db: start() }
  const sale = run(state, 'create-sale', bill({ customer: 'Bilal', customerPhone: '0311 1111111', customerAddress: 'Lahore' }))
  const saved = state.db.customers.find((entry) => entry.id === sale.customerId)
  assert.deepEqual([saved.name, saved.phone, saved.address, saved.balance, sale.customerCreated], ['Bilal', '0311 1111111', 'Lahore', 400, true])
  assert.equal(run(state, 'create-sale', bill({ customer: 'bilal ' })).customerId, saved.id)
  assert.equal(run(state, 'create-sale', bill({ customer: 'Walk-in customer', customerPhone: '+92 311 1111111' })).customerId, saved.id)
  assert.notEqual(run(state, 'create-sale', bill({ customer: 'Bilal', customerPhone: '03222222222' })).customerId, saved.id)
  assert.throws(() => run(state, 'create-sale', bill()), /customer name/)
  assert.equal(balance(state, saved.id), 1200)
  assert.equal(state.db.customers.length, 3)
})

test('A save sent twice is stored once', () => {
  const state = { db: start() }
  const first = run(state, 'create-sale', bill({ customerId: 'c1', idempotencyKey: 'a' }))
  assert.equal(run(state, 'create-sale', bill({ customerId: 'c1', idempotencyKey: 'a' })).id, first.id)
  const pay = { accountType: 'customer', accountId: 'c1', amount: 100, idempotencyKey: 'b' }
  run(state, 'account-payment', pay); run(state, 'account-payment', pay)
  assert.equal(balance(state, 'c1'), 300)
  const stock = { supplierId: 's1', idempotencyKey: 'c', items: [{ name: 'Silk', code: 'S1', quantity: 3, unitCost: 10 }] }
  run(state, 'receive-purchase', stock); run(state, 'receive-purchase', stock)
  assert.equal(state.db.purchases.length, 1)
})

test('Returns pay back the discounted price', () => {
  const state = { db: start() }
  const sale = run(state, 'create-sale', bill({ customerId: 'c1', discount: 40 }))
  assert.equal(run(state, 'customer-return', { saleId: sale.id, lineId: sale.items[0].lineId, quantity: 1 }).amount, 180)
  assert.equal(balance(state, 'c1'), 180)
  const next = run(state, 'create-sale', bill({ customerId: 'c1', payments: { cash: 220 }, items: [{ productId: 'p1', quantity: 2, price: 200 }, { isReturn: true, returnQuantity: 1, originalSaleId: sale.id, originalSaleLineId: sale.items[0].lineId }] }))
  assert.deepEqual([next.total, next.due], [220, 0])
  const cash = run(state, 'create-sale', bill({ payments: { cash: 400 } }))
  assert.throws(() => run(state, 'customer-return', { saleId: cash.id, lineId: cash.items[0].lineId, quantity: 1, refundType: 'khata' }), /cash refund/)
  assert.equal(run(state, 'customer-return', { saleId: cash.id, lineId: cash.items[0].lineId, quantity: 1 }).refundType, 'cash')
  const paid = run(state, 'create-sale', bill({ customerId: 'c1', payments: { cash: 400 } }))
  run(state, 'customer-return', { saleId: paid.id, lineId: paid.items[0].lineId, quantity: 1, refundType: 'cash' })
  ledgerMatches(state, 'customer', 'c1')
})

test('An old item can come back on a bill and enters stock', () => {
  const state = { db: start() }
  const sale = run(state, 'create-sale', bill({ payments: { cash: 250 }, items: [{ productId: 'p1', quantity: 2, price: 200 }, { isReturn: true, oldItemReturn: true, name: 'Old', code: 'O1', batchNumber: 'ML000000', quantity: 3, returnQuantity: 3, returnValue: 50, price: -50, purchaseCost: 30, supplierId: 's1', returnCondition: 'sellable' }] }))
  assert.equal(sale.total, 250)
  const product = state.db.products.find((entry) => entry.code === 'O1')
  assert.deepEqual([product.stockQuantity, product.averageCost], [3, 30])
})

test('Cheques keep their own rows and can be paid, replaced and deleted', () => {
  const state = { db: start() }
  const cheques = [{ number: '1', bank: 'HBL', amount: 100 }, { number: '2', bank: 'UBL', amount: 300 }]
  run(state, 'create-sale', bill({ customerId: 'c1', payments: { cheque: 400, cheques } }))
  assert.deepEqual(state.db.cheques.map((entry) => entry.amount), [100, 300])
  const [one, two] = state.db.cheques
  assert.equal(run(state, 'cheque-status', { chequeId: two.id, status: 'Paid by other method', settlementAmount: 100, paymentMethod: 'cash' }).status, 'Pending')
  assert.equal(balance(state, 'c1'), 300)
  const fresh = run(state, 'cheque-settle-replace', { chequeId: two.id, settlementAmount: 50, paymentMethod: 'cash', replacementCheque: { number: '3', bank: 'MCB' } })
  assert.equal(fresh.amount, 150)
  run(state, 'cheque-status', { chequeId: fresh.id, status: 'Cleared' })
  run(state, 'delete-cheque', { chequeId: one.id })
  assert.equal(balance(state, 'c1'), 100)
  ledgerMatches(state, 'customer', 'c1')
})

test('A cheque given with a delivery can be paid in cash without paying the supplier twice', () => {
  const state = { db: start() }
  const purchase = run(state, 'receive-purchase', { supplierId: 's1', items: [{ name: 'Silk', code: 'S1', quantity: 10, unitCost: 10 }], payments: { cheque: 60 }, cheques: [{ number: '9', bank: 'HBL', amount: 60 }] })
  run(state, 'cheque-status', { chequeId: state.db.cheques[0].id, status: 'Paid by other method', settlementAmount: 60, paymentMethod: 'cash' })
  assert.equal(state.db.suppliers[0].balance, 40)
  assert.equal(calculateDailyClosing(state.db, purchase.date).supplierPayments, 60)
  ledgerMatches(state, 'supplier', 's1')
})

test('Cheques of one book given to a supplier lower the balance at once and come back if unpaid', () => {
  const state = { db: start() }
  state.db.suppliers[0].balance = state.db.suppliers[0].openingBalance = 1000
  const input = { partyId: 's1', bank: 'HBL', issued: '2026-12-30', idempotencyKey: 'k', cheques: [['098', '2027-01-05'], ['099', '2027-01-12'], ['100', '2027-01-19']].map(([number, date]) => ({ number, date, amount: 100 })) }
  const owed = () => { ledgerMatches(state, 'supplier', 's1'); return state.db.suppliers[0].balance }
  const series = run(state, 'create-cheque-series', input)
  assert.deepEqual([series.count, series.firstNumber, series.lastNumber, series.amount, owed()], [3, '098', '100', 300, 700])
  run(state, 'create-cheque-series', input)
  assert.equal(state.db.cheques.length, 3)
  assert.throws(() => run(state, 'create-cheque-series', { ...input, idempotencyKey: 'z' }), /already recorded/)
  assert.throws(() => run(state, 'create-cheque-series', { ...input, idempotencyKey: '', cheques: [{ number: '5', amount: 5, date: '' }] }), /cash date/)
  const id = (number) => state.db.cheques.find((entry) => entry.number === number).id
  run(state, 'cheque-status', { chequeId: id('098'), status: 'Cleared' })
  assert.equal(owed(), 700, 'clearing does not take it off twice')
  run(state, 'cheque-status', { chequeId: id('099'), status: 'Bounced' })
  assert.equal(owed(), 800)
  assert.throws(() => run(state, 'delete-cheque-series', { seriesId: series.id }), /no longer pending/)
  run(state, 'cheque-status', { chequeId: id('100'), status: 'Paid by other method', settlementAmount: 40, paymentMethod: 'cash' })
  assert.equal(owed(), 800)
  run(state, 'cheque-replace', { chequeId: id('100'), number: '200', bank: 'HBL', expectedClearanceDate: '2027-02-01' })
  assert.equal(owed(), 800)
  run(state, 'delete-cheque', { chequeId: id('200') })
  assert.equal(owed(), 860, 'only the 40 paid in cash stays paid')
  run(state, 'cheque-status', { chequeId: id('098'), status: 'Returned' })
  assert.equal(owed(), 960)
  const second = run(state, 'create-cheque-series', { ...input, idempotencyKey: 'n', bank: 'UBL' })
  assert.equal(owed(), 660)
  run(state, 'delete-cheque-series', { seriesId: second.id })
  assert.equal(owed(), 960)
})

test('A delivery can be corrected and added to', () => {
  const state = { db: start() }
  const purchase = run(state, 'receive-purchase', { supplierId: 's1', items: [{ name: 'Silk', code: 'S1', quantity: 10, unitCost: 10 }], payments: { cash: 30 } })
  const product = purchase.items[0].productId
  const items = [{ ...purchase.items[0], quantity: 8, unitCost: 20 }, { productName: 'Net', code: 'N1', quantity: 1, unitCost: 5, batchNumber: purchase.batchNumber }]
  const edited = run(state, 'update-purchase', { purchaseId: purchase.id, items, payments: { cash: 50 } })
  assert.deepEqual([edited.total, edited.due, state.db.suppliers[0].balance], [165, 115, 115])
  const stock = state.db.products.find((entry) => entry.id === product)
  assert.deepEqual([stock.stockQuantity, stock.averageCost], [8, 20])
  ledgerMatches(state, 'supplier', 's1')
  const add = { purchaseId: purchase.id, appendStock: true, appendIdempotencyKey: 'k', appendItems: [{ productName: 'Khadar', code: 'K1', quantity: 2, unitCost: 10 }] }
  run(state, 'update-purchase', add); run(state, 'update-purchase', add)
  assert.equal(state.db.purchases.length, 1)
  assert.equal(state.db.suppliers[0].balance, 135)
  assert.equal(state.db.stockMovements.filter((entry) => entry.referenceId === purchase.id).length, 3)
  run(state, 'create-sale', { items: [{ productId: product, quantity: 5, price: 50 }], payments: { cash: 250 } })
  assert.throws(() => run(state, 'update-purchase', { purchaseId: purchase.id, items: [{ ...purchase.items[0], quantity: 1 }] }), /already sold/)
  ledgerMatches(state, 'supplier', 's1')
})

test('Yesterday\'s cash carries into the next day without an opening', () => {
  const state = { db: start() }
  run(state, 'daily-record', { type: 'closing', date: '2026-01-01', amount: 0, counted: 1000 })
  run(state, 'create-sale', bill({ payments: { cash: 400 }, date: '2026-01-02' }))
  run(state, 'expense', { amount: 50, method: 'cash', date: '2026-01-03' })
  assert.deepEqual([calculateDailyClosing(state.db, '2026-01-03').opening, calculateDailyClosing(state.db, '2026-01-05').expectedCash], [1400, 1350])
})

test('Accounts with history are hidden, unused ones are removed, archived stock stays recorded', () => {
  const state = { db: start() }
  run(state, 'create-sale', bill({ customerId: 'c1' }))
  run(state, 'remove-account', { accountType: 'customer', accountId: 'c1' })
  assert.equal(state.db.customers[0].active, false)
  run(state, 'remove-account', { accountType: 'supplier', accountId: 's1' })
  assert.equal(state.db.suppliers.length, 0)
  run(state, 'defective-stock', { productId: 'p1', quantity: 2 })
  assert.deepEqual([state.db.products[0].stockQuantity, state.db.products[0].defectiveQuantity], [18, 2])
  assert.equal(run(state, 'archive-product', { productId: 'p1' }).active, false)
})

test('An edited walk-in bill can be put on a customer\'s khata and moved to its real date', () => {
  const state = { db: start() }
  const sale = run(state, 'create-sale', bill({ payments: { cash: 400 } }))
  const edited = run(state, 'update-sale-bill', { saleId: sale.id, items: [{ lineId: sale.items[0].lineId, quantity: 2, price: 200 }], payments: { cash: 100 }, customer: 'Usman', customerPhone: '03331234567', date: '2026-02-01' })
  assert.deepEqual([edited.customer, edited.due, edited.date], ['Usman', 300, '2026-02-01'])
  assert.equal(balance(state, edited.customerId), 300)
  run(state, 'update-sale-bill', { saleId: sale.id, items: [{ lineId: sale.items[0].lineId, quantity: 2, price: 200 }], payments: { cash: 100 }, customerId: 'c1' })
  assert.deepEqual([balance(state, edited.customerId), balance(state, 'c1')], [0, 300])
  ledgerMatches(state, 'customer', 'c1'); ledgerMatches(state, 'customer', edited.customerId)
})

test('Editing a stock item changes its quantity and records the movement', () => {
  const state = { db: start() }
  const saved = run(state, 'update-product', { productId: 'p1', name: 'Lawn', stockQuantity: '15', expectedStockQuantity: 20, season: 'Summer', productType: 'suit' })
  assert.deepEqual([saved.stockQuantity, saved.season], [15, 'Summer'])
  assert.equal(state.db.stockMovements.at(-1).quantity, -5)
})
