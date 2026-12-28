import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { calculateAccountLedger, calculateBusinessTotals, createEmptyDatabase, financialPeriodDatabase, runDatabaseCommand, validateBackup } from '../src/domain/businessLogic.js'
import { customerNews, khataEntries } from '../src/domain/whatsappEvents.js'
import { buildMessage, sendCustomerWhatsAppNotification, setUrduFonts } from '../src/whatsapp/notify.js'
import { mutate } from '../src/routes/helpers.js'
import { setWorkerHooks } from '../src/background.js'
import { useTestDatabase } from './sqlDatabase.js'
import { whatsappService } from '../src/whatsapp/whatsappService.js'

const shop = (openingBalance = 500) => {
  const database = createEmptyDatabase()
  database.customers = [{ id: 'a', name: 'Ali', phone: '03001234567', balance: openingBalance, openingBalance }, { id: 'b', name: 'Bilal', phone: '03007654321', balance: 0 }]
  return database
}
const suits = (quantity, price = 100) => ({ bulkItem: true, name: 'Suits', quantity, price })
// Runs commands one after another and checks after each that the statement ends at the balance.
function story(database = shop()) {
  const run = (command, input) => {
    const before = database
    const result = runDatabaseCommand(before, command, typeof input === 'function' ? input(before) : input)
    database = result.database
    for (const customer of database.customers) {
      assert.equal(khataEntries(customer, database).reduce((sum, row) => sum + row.debit - row.credit, 0), Number(customer.balance || 0))
      assert.ok(khataEntries(customer, database).slice(1).every((row) => row.type !== 'Previous balance'))
    }
    const news = customerNews(command, result.record, before, database)
    for (const item of news) assert.doesNotMatch(buildMessage(item), /undefined|NaN|null/)
    return { news, record: result.record, before, after: database, kinds: news.map((item) => `${item.customerId}:${item.kind}${item.statement ? '+pdf' : ''}`) }
  }
  return run
}

test('Every khata entry reaches the customer', () => {
  const run = story()
  assert.deepEqual(run('balance-adjustment', { customerId: 'a', amount: 20, direction: 'debit', reason: 'private note' }).kinds, ['a:adjustment+pdf'])
  const less = run('balance-adjustment', { customerId: 'a', amount: 20, direction: 'credit', reason: 'private note' })
  assert.match(buildMessage(less.news[0]), /taken off your account/)
  assert.doesNotMatch(buildMessage(less.news[0]), /private note/)
  const sale = run('create-sale', { customerId: 'a', items: [suits(10)], payments: { cash: 400 } })
  assert.deepEqual(sale.kinds, ['a:sale+pdf'])
  assert.match(buildMessage(sale.news[0]), /Total Balance:  \*Rs\. 1,100\*/)
  assert.deepEqual(khataEntries(sale.after.customers[0], sale.after).map((row) => [row.type, row.debit, row.credit]).filter(([type]) => !type.startsWith('Balance')), [['Previous balance', 500, 0], ['Sale (credit)', 600, 0]])
  assert.deepEqual(run('customer-return', { saleId: sale.record.id, lineId: sale.record.items[0].lineId, quantity: 2 }).kinds, ['a:return+pdf'])
  assert.deepEqual(run('customer-return', { saleId: sale.record.id, lineId: sale.record.items[0].lineId, quantity: 1, refundType: 'cash' }).kinds, ['a:return'])
  const paid = run('account-payment', { accountType: 'customer', accountId: 'a', amount: 900 })
  assert.deepEqual(paid.kinds, ['a:payment+pdf'])
  assert.match(buildMessage(paid.news[0]), /Balance Clear/)
})

test('Bills: paid in full, new customer, changed, moved to another customer', () => {
  const run = story()
  const cash = run('create-sale', { customerId: 'a', items: [suits(1)], payments: { cash: 100 } })
  assert.deepEqual(cash.kinds, ['a:sale'])
  assert.match(buildMessage(cash.news[0]), /fully paid/)
  assert.deepEqual(run('create-sale', { items: [suits(1)], payments: { cash: 100 } }).kinds, [])
  const fresh = run('create-sale', { customer: 'Naya', customerPhone: '03009998887', items: [suits(2)], payments: {} })
  assert.deepEqual(fresh.kinds.map((kind) => kind.split(':')[1]), ['welcome', 'sale+pdf'])
  assert.doesNotMatch(buildMessage(fresh.news[0]), /Opening Balance/)
  const sale = run('create-sale', { customerId: 'a', items: [suits(5)], payments: {} }).record
  const line = { lineId: sale.items[0].lineId, price: 100 }
  assert.deepEqual(run('update-sale-bill', { saleId: sale.id, items: [{ ...line, quantity: 4 }] }).kinds, ['a:bill-changed+pdf'])
  assert.deepEqual(run('update-sale-bill', { saleId: sale.id, items: [{ ...line, quantity: 4 }], customerAddress: 'Mingora' }).kinds, [])
  assert.deepEqual(run('update-sale-bill', { saleId: sale.id, customerId: 'b', customer: 'Bilal', items: [{ ...line, quantity: 4 }] }).kinds, ['a:bill-removed+pdf', 'b:sale+pdf'])
})

test('A bill can be only a return, or a return larger than the new goods', () => {
  const back = (amount) => ({ bulkItem: true, isReturn: true, quantity: 2, returnQuantity: 2, amount })
  const run = story()
  const check = ({ after }, id, balance) => {
    const ledger = calculateAccountLedger(after, 'customer', id)
    assert.deepEqual([ledger.calculatedBalance, ledger.storedBalance], [balance, balance])
    assert.doesNotThrow(() => validateBackup(JSON.parse(JSON.stringify(after))))
  }
  const only = run('create-sale', { customerId: 'a', items: [back(200)] })
  assert.deepEqual([only.record.total, only.record.due, only.record.refund, only.record.refundType], [-200, 0, 200, 'khata'])
  assert.deepEqual(only.kinds, ['a:sale+pdf'])
  assert.match(buildMessage(only.news[0]), /Return received[^]*Taken off your account[^]*Rs\. 300/)
  check(only, 'a', 300)
  check(run('create-sale', { customerId: 'a', items: [suits(1), back(500)], refundType: 'khata' }), 'a', -100)
  const cash = run('create-sale', { customerId: 'a', items: [suits(1), back(150)], refundType: 'cash' })
  assert.deepEqual(cash.kinds, ['a:sale'])
  assert.deepEqual([cash.after.payments[0].type, cash.after.payments[0].amount], ['customer-refund', 50])
  check(cash, 'a', -100)
  assert.equal(calculateBusinessTotals(cash.after).netSales, -650)
  const day = cash.record.date
  assert.equal(calculateBusinessTotals(financialPeriodDatabase(cash.after, day, day)).netSales, -650)
  assert.equal(run('create-sale', { items: [back(80)] }).record.refundType, 'cash')
  assert.throws(() => run('create-sale', { items: [back(80)], refundType: 'khata' }), /customer name/)
  assert.throws(() => run('create-sale', { customerId: 'a', items: [back(80)], payments: { cash: 10 } }), /cannot exceed/)
})

test('Held orders send the same bill message', () => {
  const run = story()
  const held = run('hold-order', { customerId: 'a', items: [suits(3)] })
  assert.deepEqual(held.kinds, [])
  assert.deepEqual(run('complete-held-order', { heldId: held.record.id }).kinds, ['a:sale+pdf'])
})

test('Cheques: received, cleared, bounced, replaced, deleted', () => {
  const run = story(shop(5000))
  const pay = (amount) => run('account-payment', { accountType: 'customer', accountId: 'a', amount, method: 'cheque', cheque: { number: `N${amount}`, bank: 'HBL' } })
  const first = pay(1000)
  assert.deepEqual(first.kinds, ['a:cheque-received'])
  const id = first.news[0].cheque.id
  assert.deepEqual(run('cheque-status', { chequeId: id, status: 'Under Clearing' }).kinds, [])
  assert.deepEqual(run('cheque-status', { chequeId: id, status: 'Cleared' }).kinds, ['a:cheque-cleared+pdf'])
  assert.deepEqual(run('cheque-status', { chequeId: id, status: 'Bounced' }).kinds, ['a:cheque-returned+pdf'])
  const second = pay(600).news[0].cheque.id
  assert.deepEqual(run('cheque-status', { chequeId: second, status: 'Paid by other method', settlementAmount: 100, paymentMethod: 'cash' }).kinds, ['a:payment+pdf'])
  assert.deepEqual(run('cheque-settle-replace', { chequeId: second, settlementAmount: 200, paymentMethod: 'cash', replacementCheque: { number: 'R1', bank: 'UBL' } }).kinds, ['a:payment', 'a:cheque-received+pdf'])
  assert.deepEqual(run('delete-cheque', { chequeId: pay(50).news[0].cheque.id }).kinds, ['a:cheque-cancelled'])
  const bill = run('create-sale', { customerId: 'b', items: [suits(4)], payments: { cheque: 400, cheques: [{ amount: 400, number: 'S1', bank: 'MCB' }] } })
  assert.deepEqual(bill.kinds, ['b:sale+pdf'])
  assert.deepEqual(run('cheque-status', { chequeId: bill.after.cheques.find((entry) => entry.number === 'S1').id, status: 'Cleared' }).kinds, ['b:cheque-cleared+pdf'])
})

test('Nothing goes out for suppliers, a restored backup or when messages are off', () => {
  const run = story()
  const supplier = run('create-supplier', { name: 'Mill' })
  assert.deepEqual(supplier.kinds, [])
  assert.deepEqual(run('account-payment', { accountType: 'supplier', accountId: supplier.record.id, amount: 5, method: 'cheque', cheque: { number: '1', bank: 'X' } }).kinds, [])
  const data = run('balance-adjustment', { customerId: 'a', amount: 5, direction: 'debit', reason: 'x' })
  assert.deepEqual(customerNews('restore-backup', { restored: true }, data.before, data.after), [])
  assert.deepEqual(customerNews('balance-adjustment', data.record, data.before, { ...data.after, settings: { whatsappNotifications: false } }), [])
})

test('One customer without a number or a failed message does not stop the others', async (t) => {
  const font = (pattern) => readFileSync(new URL(`../${readdirSync(new URL('..', import.meta.url), { recursive: true }).find((file) => !file.includes('node_modules') && pattern.test(file))}`, import.meta.url))
  setUrduFonts(font(/\.ttf$/), font(/Bold[^/]*\.ttf$/))
  const sent = []
  t.mock.method(whatsappService, 'senderFor', async () => 'owner')
  t.mock.method(whatsappService, 'sendTextMessage', async (_from, to) => { if (to.endsWith('4567')) throw new Error('offline'); sent.push(['text', to]) })
  t.mock.method(whatsappService, 'sendDocument', async (_from, to, pdf) => sent.push([pdf.subarray(0, 4).toString(), to]))
  t.mock.method(console, 'error', () => {})
  const before = shop()
  before.customers = before.customers.map((entry) => ({ ...entry, balance: 500 }))
  const { record, database: after } = runDatabaseCommand(before, 'bulk-recovery', { items: [{ accountId: 'a', amount: 10 }, { accountId: 'b', amount: 10 }] })
  await sendCustomerWhatsAppNotification('bulk-recovery', record, { _id: 'u' }, { before, after })
  assert.deepEqual(sent, [['text', '923007654321'], ['%PDF', '923007654321']])
})

test('Saving through the server sends the message once, not again for a repeated save', async (t) => {
  useTestDatabase()
  const jobs = []
  setWorkerHooks({ keepAlive: (job) => jobs.push(job), stayAwake: () => {} })
  const texts = []
  t.mock.method(whatsappService, 'senderFor', async () => 'owner')
  t.mock.method(whatsappService, 'sendTextMessage', async (_from, _to, text) => texts.push(text))
  t.mock.method(whatsappService, 'sendDocument', async () => texts.push('pdf'))
  const save = async (command, body) => {
    let data
    const res = { status: () => res, json: (answer) => { data = answer.data } }
    await mutate(command)({ body, user: { _id: 'u', name: 'U' } }, res, (error) => { throw error })
    await Promise.all(jobs)
    return data
  }
  const customer = await save('create-customer', { name: 'Ali', phone: '03001234567' })
  const entry = { customerId: customer.id, amount: 250, direction: 'debit', reason: 'x', idempotencyKey: 'k1' }
  await save('balance-adjustment', entry)
  await save('balance-adjustment', entry)
  assert.equal(texts.length, 3)
  assert.match(texts[1], /Rs\. 250/)
  assert.equal(texts[2], 'pdf')
})
