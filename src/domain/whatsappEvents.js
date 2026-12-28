const BOUNCED = ['Returned', 'Bounced', 'Bounced / Dishonoured']
const byId = (rows, id) => (rows || []).find((entry) => entry.id === id)
const added = (before, after) => {
  const known = new Set((before || []).map((entry) => entry.id))
  return (after || []).filter((entry) => !known.has(entry.id))
}
const fromCustomer = (cheque) => cheque.partyType === 'customer' && cheque.direction !== 'given'

// What one saved command means to customers, as the messages to send in order. `before` and `after`
// are the shop's data around that command. `statement` is set on a customer's
// last message when their khata balance moved.
export function customerNews(command, record, before, after) {
  if (!record || !before || !after || after.settings?.whatsappNotifications === false) return []
  const news = []
  const add = (customerId, kind, details = {}) => { if (customerId) news.push({ customerId, kind, ...details }) }
  const addSale = (sale) => {
    if (sale.customerId && !byId(before.customers, sale.customerId)) add(sale.customerId, 'welcome', { newWithBill: true })
    add(sale.customerId, 'sale', { sale })
  }

  if (command === 'create-customer') add(record.id, 'welcome')
  else if (command === 'create-sale' || command === 'complete-held-order') addSale(record)
  else if (command === 'partial-deliver-held-order') addSale(record.sale)
  else if (command === 'update-sale-bill') {
    const old = byId(before.sales, record.id)
    if (old?.customerId !== record.customerId) {
      add(old?.customerId, 'bill-removed', { sale: old })
      addSale(record)
    } else if (old && (Number(old.total) !== Number(record.total) || Number(old.due) !== Number(record.due))) {
      add(record.customerId, 'bill-changed', { sale: record, old })
    }
  } else if (command === 'customer-return') add(record.customerId, 'return', { entry: record })
  else if (command === 'balance-adjustment') add(record.customerId, 'adjustment', { entry: record })
  else if (['account-payment', 'bulk-recovery', 'installment-payment', 'cheque-status', 'cheque-settle-replace', 'cheque-replace', 'create-cheque'].includes(command)) {
    for (const payment of added(before.payments, after.payments)) {
      if (payment.type === 'customer-payment') add(payment.customerId, payment.method === 'cheque-cleared' ? 'cheque-cleared' : 'payment', { payment })
    }
    for (const cheque of added(before.cheques, after.cheques)) {
      if (fromCustomer(cheque)) add(cheque.partyId, 'cheque-received', { cheque })
    }
    if (command === 'cheque-status' && fromCustomer(record)) {
      if (BOUNCED.includes(record.status)) add(record.partyId, 'cheque-returned', { cheque: record })
      if (record.status === 'Cancelled') add(record.partyId, 'cheque-cancelled', { cheque: record })
    }
  } else if (command === 'delete-cheque' && fromCustomer(record)) add(record.partyId, 'cheque-cancelled', { cheque: record })

  return news.flatMap((item, index) => {
    const customer = byId(after.customers, item.customerId)
    if (!customer) return []
    const moved = Number(customer.balance || 0) !== Number(byId(before.customers, customer.id)?.balance || 0)
    const last = !news.slice(index + 1).some((next) => next.customerId === item.customerId)
    return [{ ...item, customer, statement: item.kind !== 'welcome' && moved && last }]
  })
}

// The rows of a customer's khata, oldest first. They always add up to the balance: what older
// records do not explain, such as an opening balance, is the first row.
export function khataEntries(customer, database) {
  const own = (rows) => (rows || []).filter((entry) => entry.customerId === customer.id)
  const sales = own(database.sales)
  const saleIds = new Set(sales.map((sale) => sale.id))
  const rows = []
  const push = (entry, type, number, debit, credit) => rows.push({ date: String(entry.date || entry.createdAt || '').slice(0, 10), at: String(entry.createdAt || ''), type, number: number || '', debit, credit })
  for (const sale of sales) {
    const unpaid = Number(sale.total || 0) - Number(sale.paid || sale.amountPaid || 0)
    if (unpaid > 0) push(sale, 'Sale (credit)', sale.number, unpaid, 0)
    else if (sale.refundType === 'khata') push(sale, 'Return', sale.number, 0, Number(sale.refund || 0))
  }
  for (const payment of own(database.payments)) {
    const amount = Number(payment.amount || 0)
    if (payment.type === 'cheque-reversal') push(payment, 'Cheque returned', '', amount, 0)
    if (payment.type !== 'customer-payment' || !amount) continue
    // Money paid with the bill itself is already taken off the bill's unpaid amount.
    if (!payment.accountType && payment.method !== 'cheque-cleared' && saleIds.has(payment.referenceId)) continue
    push(payment, payment.method === 'cheque-cleared' ? 'Cheque cleared' : `Payment (${payment.method || 'cash'})`, '', 0, amount)
  }
  for (const entry of own(database.accountAdjustments)) {
    const amount = Number(entry.amount || 0)
    if (entry.direction === 'debit') push(entry, 'Balance added', '', amount, 0)
    else push(entry, 'Balance reduced', '', 0, amount)
  }
  for (const entry of own(database.returns)) {
    if (entry.refundType === 'khata') push(entry, 'Return', entry.saleNumber, 0, Number(entry.amount || 0))
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at))
  const earlier = Math.round((Number(customer.balance || 0) - rows.reduce((sum, row) => sum + row.debit - row.credit, 0)) * 100) / 100
  if (earlier) rows.unshift({ date: '', type: 'Previous balance', number: '', debit: Math.max(0, earlier), credit: Math.max(0, -earlier) })
  return rows
}
