import { nextReceivingBatch, receivingLabel } from './receiving.js'

export const APP_DB_VERSION = 2

export function createEmptyDatabase() {
  return {
    version: APP_DB_VERSION,
    products: [],
    tanTypes: [],
    categories: [],
    customers: [],
    suppliers: [],
    sales: [],
    purchases: [],
    returns: [],
    supplierReturns: [],
    payments: [],
    accountAdjustments: [],
    cheques: [],
    expenses: [],
    heldOrders: [],
    claims: [],
    stockMovements: [],
    stockAudits: [],
    dailyClosings: [],
    settings: {},
    business: {},
    counters: {},
    auditHistory: [],
    financeEntries: [],
    installments: [],
    bankAccounts: [],
    bankTransactions: [],
    bankBalanceRecords: [],
  }
}

const now = () => new Date().toISOString()
export const localDateString = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
export const businessDateString = (date = new Date(), timeZone = process.env.BUSINESS_TIMEZONE || 'Asia/Karachi') => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}
export const DEFAULT_BRANCH_ID = 'default'
export const normalizeBranchId = (value) => String(value || DEFAULT_BRANCH_ID)
const recordMatchesBranch = (entry, branchId) => normalizeBranchId(entry?.branchId) === normalizeBranchId(branchId)
export function saleDayStatus(database, { date = businessDateString(), branchId = DEFAULT_BRANCH_ID } = {}) {
  const normalizedBranchId = normalizeBranchId(branchId)
  const records = database.dailyClosings || []
  const openingCompleted = records.some((entry) => entry.date === date && entry.type === 'opening' && recordMatchesBranch(entry, normalizedBranchId))
  const closingCompleted = records.some((entry) => entry.date === date && entry.type === 'closing' && recordMatchesBranch(entry, normalizedBranchId))
  return { date, branchId: normalizedBranchId, openingCompleted, closingCompleted, canCreateSale: true, reason: '' }
}
const dateOf = (value) => {
  if (!value) return businessDateString()
  const date = String(value).slice(0, 10)
  const parsed = new Date(`${date}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw new Error('Enter a valid date.')
  return date
}
const billDate = (value, today) => {
  const date = value ? dateOf(value) : today
  if (date > today) throw new Error('The bill date cannot be in the future.')
  return date
}
const amountOf = (value) => {
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Amounts must be zero or greater.')
  return amount
}
const money = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100
const positiveQuantity = (value) => {
  const quantity = Number(value)
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error('Quantity must be a positive whole number.')
  return quantity
}
const nonnegativeWholeQuantity = (value) => {
  const quantity = Number(value)
  if (!Number.isInteger(quantity) || quantity < 0) throw new Error('Stock quantity must be a non-negative whole number.')
  return quantity
}
const makeId = (prefix) => `${prefix}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`}`
const record = (prefix, values) => ({ id: makeId(prefix), createdAt: now(), ...values })
export function receivingBatchNumber(database, supplier, date) {
  return nextReceivingBatch(database, supplier, date).batchNumber
}

function addAudit(database, type, referenceId, description) {
  return [...database.auditHistory, record('audit', { type, referenceId, description, date: now() })]
}

function updateBalance(rows, id, delta) {
  if (!id) return rows
  let found = false
  const updated = rows.map((row) => {
    if (row.id !== id) return row
    found = true
    return { ...row, balance: Number(row.balance ?? row.openingBalance ?? 0) + delta }
  })
  if (!found) throw new Error('The selected account could not be found.')
  return updated
}

function getProduct(products, item) {
  let product
  if (item.productId) {
    product = products.find((entry) => entry.id === item.productId)
    if (!product) throw new Error('The selected stock item could not be found. Refresh the item list and choose it again.')
  } else {
    const code = String(item.productCode ?? item.code ?? '').trim().toLowerCase()
    const name = String(item.name ?? item.productName ?? '').trim().toLowerCase()
    const matches = code ? products.filter((entry) => entry.code?.trim().toLowerCase() === code) : products.filter((entry) => entry.name?.trim().toLowerCase() === name)
    if (matches.length > 1) throw new Error('This article exists in multiple stock batches. Select the exact batch before continuing.')
    product = matches[0]
  }
  if (!product) throw new Error(`Product “${item.name ?? item.productName ?? item.code ?? 'unknown'}” was not found in stock.`)
  if (product.active === false) throw new Error(`${product.name} is inactive and cannot be sold.`)
  return product
}

// What a returned item is worth after its share of the bill's discount. The website uses the same sum.
export function returnRefundAmount(sale, item, quantity, alreadyReturned = 0) {
  const meters = (line) => line.productType === 'tan' ? Number(line.metersPerTan || 0) : 1
  const price = Number(item.unitPrice ?? item.price ?? 0) * meters(item)
  const subtotal = Number(sale.subtotal ?? (sale.items || []).filter((line) => !line.isReturn).reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.unitPrice ?? line.price ?? 0) * meters(line), 0))
  const unitNet = price * (subtotal > 0 ? Math.max(0, 1 - Number(sale.discount || 0) / subtotal) : 1)
  const cents = (value) => Math.round((value + Number.EPSILON) * 100)
  return (cents((alreadyReturned + quantity) * unitNet) - cents(alreadyReturned * unitNet)) / 100
}

const isSuitPool = (entry) => entry.active !== false && entry.productType !== 'tan' && String(entry.name || '').trim().toLowerCase() === 'suits'

const isBulkSuit = (item) => Boolean(item.bulkItem) || (!item.productId && item.productType !== 'tan' && String(item.name ?? item.productName ?? '').trim().toLowerCase() === 'suits')

function addMovement(database, { productId, type, quantity, referenceId, date, note }) {
  return [...database.stockMovements, record('move', { productId, type, quantity, referenceId, date, note })]
}

function addPayment(database, payment) {
  return [...database.payments, record('payment', { date: dateOf(payment.date), createdAt: now(), ...payment })]
}

function validateSplits(total, payments) {
  const cash = amountOf(payments?.cash ?? 0)
  const bank = amountOf(payments?.bank ?? 0)
  const cheque = amountOf(payments?.cheque ?? 0)
  if (cash + bank > total + 0.005) throw new Error('Cash and bank payments cannot exceed the bill total.')
  if (cheque > total + 0.005) throw new Error('Cheque amount cannot exceed the bill total.')
  return { cash, bank, cheque, credit: money(Math.max(0, total - cash - bank)) }
}

const phoneKey = (value) => String(value || '').replace(/\D/g, '').slice(-10)
const isWalkInName = (value) => ['', 'walk-in', 'walk-in customer', 'عام گاہک'].includes(String(value || '').trim().toLowerCase())

// The account a bill belongs to. A name typed at the counter becomes a saved customer, so nobody has
// to leave the bill to add one.
function resolveSaleCustomer(database, input) {
  const phone = String(input.customerPhone || '').trim()
  const address = String(input.customerAddress || '').trim()
  const useExisting = (customer) => {
    const filled = { ...customer, phone: customer.phone || phone, address: customer.address || address, active: true }
    const changed = filled.phone !== (customer.phone || '') || filled.address !== (customer.address || '') || customer.active === false
    return { database: changed ? { ...database, customers: database.customers.map((entry) => entry.id === customer.id ? filled : entry) } : database, customer: changed ? filled : customer, created: false }
  }
  if (input.customerId && input.customerId !== 'walk-in') {
    const customer = database.customers.find((entry) => entry.id === input.customerId)
    if (!customer) throw new Error('The selected customer could not be found.')
    return useExisting(customer)
  }
  const typed = isWalkInName(input.customer) ? '' : String(input.customer).trim()
  const samePhone = (entry) => phoneKey(phone).length >= 7 && phoneKey(entry.phone) === phoneKey(phone)
  if (!typed) {
    const matches = database.customers.filter(samePhone)
    return matches.length === 1 ? useExisting(matches[0]) : { database, customer: null, created: false }
  }
  const sameName = (entry, name) => entry.name.trim().toLowerCase() === name.toLowerCase()
  const named = database.customers.find((entry) => sameName(entry, typed))
  // Two people can share a name. A different number means a different person.
  if (named && (!phone || !named.phone || samePhone(named))) return useExisting(named)
  const name = named ? `${typed} (${phone})` : typed
  const again = named && database.customers.find((entry) => sameName(entry, name))
  if (again) return useExisting(again)
  const added = createAccount(database, 'customer', { name, phone, address })
  return { database: added.database, customer: added.record, created: true }
}

export function createSale(original, originalInput) {
  const idempotencyKey = String(originalInput.idempotencyKey || '')
  const alreadySaved = idempotencyKey && original.sales.find((entry) => entry.idempotencyKey === idempotencyKey)
  if (alreadySaved) return { database: original, record: alreadySaved }
  const resolved = resolveSaleCustomer(original, originalInput)
  const database = resolved.database
  const input = { ...originalInput, customerId: resolved.customer?.id || null, customer: resolved.customer?.name || originalInput.customer }
  if (!Array.isArray(input.items) || input.items.length === 0) throw new Error('Add at least one item before saving the sale.')
  const saleInputs = input.items.filter((item) => !item.isReturn)
  const returnInputs = input.items.filter((item) => item.isReturn || item.returnQuantity)
  const saleItems = saleInputs.map((item) => {
    const quantity = positiveQuantity(item.quantity)
    // Suits billed as a total are not tied to received stock, so nothing is deducted for them.
    const product = isBulkSuit(item) ? null : item.productId ? getProduct(database.products, item) : database.products.find((entry) => entry.name?.trim().toLowerCase() === String(item.name ?? item.productName ?? '').trim().toLowerCase()) || null
    if (product) {
      const unitPrice = amountOf(item.price ?? item.unitPrice ?? product.salePrice)
      const reserved = Number(product.reservedQuantity || 0)
      if (Number(product.stockQuantity || 0) - reserved < quantity) throw new Error(`Not enough available stock for ${product.name}.`)
      if (product.productType === 'tan' && (!(Number(product.metersPerTan) > 0) || !(Number(product.salePricePerMeter) >= 0))) throw new Error('Tan stock is missing valid length or price details.')
      const tan = product.productType === 'tan'
      const lineTotal = money(tan ? quantity * Number(product.metersPerTan) * unitPrice : quantity * unitPrice)
      return { lineId: makeId('line'), productId: product.id, code: product.code ?? '', name: product.name, productType: tan ? 'tan' : 'suit', tanType: product.tanType || '', batchNumber: product.batchNumber || '', metersPerTan: tan ? Number(product.metersPerTan) : undefined, quantity, price: unitPrice, unitPrice, unitCostAtSale: Number(product.averageCost || 0), lineTotal }
    }
    const unitPrice = amountOf(item.price ?? item.unitPrice ?? 0)
    const lineTotal = money(quantity * unitPrice)
    const bulkName = item.name || item.productName || 'Suits'
    return { lineId: makeId('line'), ...(isBulkSuit(item) ? { bulkItem: true } : {}), productId: null, code: item.code || '', name: bulkName, productType: 'suit', tanType: '', batchNumber: '', metersPerTan: undefined, quantity, price: unitPrice, unitPrice, unitCostAtSale: 0, lineTotal }
  })
  const subtotal = saleItems.reduce((sum, item) => sum + item.lineTotal, 0)
  for (const product of database.products) {
    const requested = saleItems.filter((item) => item.productId && item.productId === product.id).reduce((sum, item) => sum + item.quantity, 0)
    if (requested > 0 && Number(product.stockQuantity || 0) - Number(product.reservedQuantity || 0) < requested) throw new Error(`Not enough available stock for ${product.name}.`)
  }
  const oldReturns = returnInputs.filter((item) => item.oldItemReturn).map((item) => {
    const quantity = positiveQuantity(item.returnQuantity ?? item.quantity)
    const value = amountOf(item.returnValue ?? Math.abs(Number(item.price)))
    const name = String(item.name || '').trim()
    const code = String(item.returnCode || item.code || '').trim()
    if (!name || !code) throw new Error('Enter the item name and article code of the old item.')
    if (!(value > 0)) throw new Error('Return value must be a positive amount.')
    const supplier = database.suppliers.find((entry) => entry.id === item.supplierId)
    if (!supplier) throw new Error('Choose the supplier of the old item.')
    return { quantity, value, name, code, supplierId: supplier.id, batchNumber: String(item.batchNumber || '').trim(), cost: amountOf(item.purchaseCost ?? 0), condition: item.returnCondition || 'sellable', reason: String(item.reason || '').trim(), amount: money(quantity * value) }
  })
  const isBulkReturn = (item) => Boolean(item.bulkItem) && !item.originalSaleId
  const bulkReturns = returnInputs.filter(isBulkReturn).map((item) => {
    const quantity = positiveQuantity(item.returnQuantity ?? item.quantity)
    const amount = money(item.amount == null ? quantity * Math.abs(Number(item.price)) : amountOf(item.amount))
    if (!(amount > 0)) throw new Error('Enter the total amount of the returned suits.')
    return { lineId: makeId('line'), bulkItem: true, productId: null, code: '', name: 'Return · Suits', productType: 'suit', tanType: '', batchNumber: '', quantity, price: -amount / quantity, unitPrice: -amount / quantity, unitCostAtSale: 0, lineTotal: -amount, isReturn: true, returnCondition: 'sellable' }
  })
  const returnItems = returnInputs.filter((item) => !isBulkReturn(item) && !item.oldItemReturn).map((item) => {
    const originalSale = database.sales.find((sale) => sale.id === item.originalSaleId && (!input.customerId || sale.customerId === input.customerId))
    if (!originalSale) throw new Error('Each cart return must be linked to a previous sale for this customer.')
    const originalItem = item.originalSaleLineId
      ? originalSale.items.find((entry) => entry.lineId === item.originalSaleLineId)
      : originalSale.items.find((entry) => entry.productId === item.productId || entry.code === item.returnCode)
    if (!originalItem) throw new Error('The returned item is not on the linked sale.')
    const quantity = positiveQuantity(item.returnQuantity ?? item.quantity)
    const alreadyReturned = database.returns.filter((entry) => entry.saleId === originalSale.id && (entry.lineId ? entry.lineId === originalItem.lineId : entry.productId === originalItem.productId)).reduce((sum, entry) => sum + Number(entry.quantity || 0), 0)
    if (alreadyReturned + quantity > originalItem.quantity) throw new Error('Return quantity exceeds the amount sold and not yet returned.')
    return { originalSale, originalItem, quantity, condition: item.returnCondition || 'sellable', amount: returnRefundAmount(originalSale, originalItem, quantity, alreadyReturned) }
  })
  for (let i = 0; i < returnItems.length; i += 1) {
    const current = returnItems.slice(0, i).filter((entry) => entry.originalItem.lineId === returnItems[i].originalItem.lineId && entry.originalSale.id === returnItems[i].originalSale.id).reduce((sum, entry) => sum + entry.quantity, 0)
    const already = database.returns.filter((entry) => entry.saleId === returnItems[i].originalSale.id && entry.lineId === returnItems[i].originalItem.lineId).reduce((sum, entry) => sum + Number(entry.quantity || 0), 0)
    if (already + current + returnItems[i].quantity > returnItems[i].originalItem.quantity) throw new Error('Combined return quantities exceed the amount sold.')
  }
  const discount = amountOf(input.discount ?? 0)
  if (discount > subtotal) throw new Error('Discount cannot exceed the subtotal.')
  const returnTotal = returnItems.reduce((sum, item) => sum + item.amount, 0) - bulkReturns.reduce((sum, item) => sum + item.lineTotal, 0) + oldReturns.reduce((sum, item) => sum + item.amount, 0)
  const total = money(subtotal - discount - returnTotal)
  // Goods worth more than the bill came back, or nothing new was bought: the shop owes the customer
  // the difference, on the khata or in cash. The bill then has a total below zero.
  const refund = Math.max(0, -total)
  const refundType = refund > 0 ? input.refundType || (input.customerId ? 'khata' : 'cash') : ''
  if (refund > 0 && !['cash', 'khata'].includes(refundType)) throw new Error('Refund type must be cash or khata.')
  if (refundType === 'khata' && !input.customerId) throw new Error('Enter the customer name to put the refund on the khata, or choose a cash refund.')
  const payable = Math.max(0, total)
  const split = validateSplits(payable, input.payments)
  if (split.cash + split.bank + split.cheque > payable + 0.005) throw new Error('Combined cash, bank and cheque payments cannot exceed the bill total.')
  if (split.credit > 0 && !input.customerId) throw new Error('Enter the customer name before saving a bill with an unpaid balance.')
  const bankDetails = split.bank > 0 ? {
    bankName: String(input.bankDetails?.bankName || '').trim(),
    accountNumber: String(input.bankDetails?.accountNumber || '').trim(),
    amount: split.bank,
  } : null
  const chequeRows = split.cheque > 0 ? (Array.isArray(input.payments?.cheques) ? input.payments.cheques : Array.isArray(input.cheques) ? input.cheques : []).filter((entry) => Number(entry.amount) > 0) : []
  if (chequeRows.length && Math.abs(chequeRows.reduce((sum, entry) => sum + Number(entry.amount), 0) - split.cheque) > 0.005) throw new Error('Cheque entries must add up to the cheque payment amount.')
  const sale = record('sale', {
    number: input.number || `INV-${String((database.counters?.sale || 0) + 1).padStart(4, '0')}`,
    date: dateOf(input.date),
    branchId: normalizeBranchId(input.branchId),
    customerId: input.customerId || null,
    customer: input.customer || database.customers.find((entry) => entry.id === input.customerId)?.name || '',
    customerDetails: input.customerDetails || null,
    customerPhone: input.customerPhone || resolved.customer?.phone || '',
    customerAddress: input.customerAddress || resolved.customer?.address || '',
    ...(idempotencyKey ? { idempotencyKey } : {}),
    ...(resolved.created ? { customerCreated: true } : {}),
    previousBalance: Number(resolved.customer?.balance || 0),
    padInvoiceNumber: input.padInvoiceNumber || input.paidInvoiceNumber || '',
    items: [...saleItems, ...returnItems.map(({ originalSale, originalItem, quantity, condition, amount }) => ({ lineId: makeId('line'), productId: originalItem.productId, code: originalItem.code, name: `Return · ${originalItem.name}`, productType: originalItem.productType || 'suit', tanType: originalItem.tanType || '', batchNumber: originalItem.batchNumber || '', metersPerTan: originalItem.metersPerTan, quantity, price: -amount / quantity / (originalItem.productType === 'tan' ? Number(originalItem.metersPerTan || 1) : 1), unitPrice: -amount / quantity / (originalItem.productType === 'tan' ? Number(originalItem.metersPerTan || 1) : 1), unitCostAtSale: Number(originalItem.unitCostAtSale || 0), lineTotal: -amount, isReturn: true, returnCondition: condition, originalSaleId: originalSale.id, originalSaleLineId: originalItem.lineId })), ...bulkReturns, ...oldReturns.map((item) => ({ lineId: makeId('line'), productId: null, code: item.code, name: `Return · ${item.name}`, productType: 'suit', tanType: '', batchNumber: item.batchNumber, quantity: item.quantity, price: -item.value, unitPrice: -item.value, unitCostAtSale: item.cost, lineTotal: -item.amount, isReturn: true, oldItemReturn: true, returnCondition: item.condition }))],
    subtotal,
    discount,
    returnTotal,
    total,
    payments: { cash: split.cash, bank: split.bank, cheque: split.cheque },
    bankDetails,
    paid: split.cash + split.bank,
    due: split.credit,
    ...(refund > 0 ? { refund, refundType } : {}),
    paymentDue: input.paymentDue || '',
    status: split.credit > 0 ? 'credit' : 'paid',
  })
  let products = database.products.map((product) => {
    const sold = saleItems.filter((item) => item.productId === product.id).reduce((sum, item) => sum + item.quantity, 0)
    const returnedSellable = returnItems.filter((item) => item.originalItem.productId === product.id && item.condition === 'sellable').reduce((sum, item) => sum + item.quantity, 0)
    const returnedDefective = returnItems.filter((item) => item.originalItem.productId === product.id && item.condition !== 'sellable').reduce((sum, item) => sum + item.quantity, 0)
    return sold || returnedSellable || returnedDefective ? { ...product, stockQuantity: Number(product.stockQuantity || 0) - sold + returnedSellable, defectiveQuantity: Number(product.defectiveQuantity || 0) + returnedDefective } : product
  })
  let stockMovements = database.stockMovements
  for (const item of saleItems) stockMovements = addMovement({ ...database, stockMovements }, { productId: item.productId, type: 'sale', quantity: -item.quantity, referenceId: sale.id, date: sale.date, note: sale.number || 'Sale' })
  let returnRecords = bulkReturns.map((item) => record('return', { saleId: null, saleNumber: sale.number, adjustmentSaleId: sale.id, customerId: sale.customerId, productId: null, lineId: item.lineId, code: '', itemName: 'Suits', productType: 'suit', bulkItem: true, quantity: item.quantity, unitPrice: -item.unitPrice, unitCostAtSale: 0, amount: -item.lineTotal, condition: 'sellable', refundType: 'sale-adjustment', date: sale.date }))
  for (const item of returnItems) {
    const returnRecord = record('return', { saleId: item.originalSale.id, saleNumber: item.originalSale.number, adjustmentSaleId: sale.id, customerId: item.originalSale.customerId, productId: item.originalItem.productId, lineId: item.originalItem.lineId, code: item.originalItem.code, itemName: item.originalItem.name, productType: item.originalItem.productType || 'suit', tanType: item.originalItem.tanType || '', batchNumber: item.originalItem.batchNumber || '', metersPerTan: item.originalItem.metersPerTan, quantity: item.quantity, unitPrice: item.amount / item.quantity, amount: item.amount, condition: item.condition, refundType: 'sale-adjustment', date: sale.date })
    returnRecords.push(returnRecord)
    stockMovements = addMovement({ ...database, stockMovements }, { productId: item.originalItem.productId, type: item.condition === 'sellable' ? 'customer-return' : 'customer-return-defective', quantity: item.quantity, referenceId: returnRecord.id, date: sale.date, note: item.originalSale.number })
  }
  for (const item of oldReturns) {
    const sellable = item.condition === 'sellable'
    const match = products.find((entry) => entry.active !== false && entry.supplierId === item.supplierId && String(entry.code || '').toLowerCase() === item.code.toLowerCase() && String(entry.batchNumber || '') === item.batchNumber)
    const product = match || record('product', { name: item.name, code: item.code, categoryId: null, stockQuantity: 0, reservedQuantity: 0, defectiveQuantity: 0, averageCost: item.cost, salePrice: item.value, supplierId: item.supplierId, batchNumber: item.batchNumber, rackLocation: '', active: true })
    const stock = Number(product.stockQuantity || 0)
    const updated = sellable
      ? { ...product, stockQuantity: stock + item.quantity, averageCost: (stock * Number(product.averageCost || 0) + item.quantity * item.cost) / (stock + item.quantity) }
      : { ...product, defectiveQuantity: Number(product.defectiveQuantity || 0) + item.quantity }
    products = match ? products.map((entry) => entry.id === product.id ? updated : entry) : [updated, ...products]
    const returnRecord = record('return', { saleId: null, saleNumber: sale.number, adjustmentSaleId: sale.id, customerId: sale.customerId, productId: product.id, lineId: null, code: item.code, itemName: item.name, productType: 'suit', batchNumber: item.batchNumber, oldItemReturn: true, quantity: item.quantity, unitPrice: item.value, unitCostAtSale: item.cost, amount: item.amount, condition: item.condition, reason: item.reason, refundType: 'sale-adjustment', date: sale.date })
    returnRecords.push(returnRecord)
    stockMovements = addMovement({ ...database, stockMovements }, { productId: product.id, type: sellable ? 'customer-return' : 'customer-return-defective', quantity: item.quantity, referenceId: returnRecord.id, date: sale.date, note: item.reason || 'Old item return' })
  }
  let customers = database.customers
  if (sale.customerId && split.credit > 0) customers = updateBalance(customers, sale.customerId, split.credit)
  if (refundType === 'khata') customers = updateBalance(customers, sale.customerId, -refund)
  let next = { ...database, products, customers, sales: [sale, ...database.sales], returns: [...returnRecords, ...database.returns], stockMovements }
  if (split.cash > 0) next = { ...next, payments: addPayment(next, { type: 'customer-payment', method: 'cash', amount: split.cash, customerId: sale.customerId, referenceId: sale.id, date: sale.date }) }
  if (refundType === 'cash') next = { ...next, payments: addPayment(next, { type: 'customer-refund', method: 'cash', amount: refund, customerId: sale.customerId, referenceId: sale.id, date: sale.date }) }
  if (split.bank > 0) next = { ...next, payments: addPayment(next, { type: 'customer-payment', method: 'bank', amount: split.bank, bankDetails, customerId: sale.customerId, referenceId: sale.id, date: sale.date }) }
  if (split.cheque > 0) {
    const rows = chequeRows.length ? chequeRows : [{ ...input.cheque, amount: split.cheque }]
    next = { ...next, cheques: [...rows.map((entry) => record('cheque', { direction: 'received', partyType: 'customer', partyId: sale.customerId, party: sale.customer, amount: amountOf(entry.amount), issued: entry.issued || entry.chequeDate || sale.date, bank: String(entry.bank || entry.bankName || '').trim(), number: String(entry.number || entry.chequeNumber || '').trim(), expectedClearanceDate: entry.expectedClearanceDate || entry.dueDate || '', sourceType: 'sale', referenceId: sale.id, status: 'Pending' })), ...next.cheques] }
  }
  next = { ...next, counters: { ...next.counters, sale: (next.counters.sale || 0) + 1 }, auditHistory: addAudit(next, 'sale', sale.id, `Sale ${sale.number || sale.id} recorded`) }
  return { database: next, record: sale }
}

export function receivePurchase(database, input) {
  const idempotencyKey = String(input.idempotencyKey || '')
  const alreadySaved = idempotencyKey && database.purchases.find((entry) => entry.idempotencyKey === idempotencyKey)
  if (alreadySaved) return { database, record: alreadySaved }
  if (!Array.isArray(input.items) || input.items.length === 0) throw new Error('Add at least one stock item before saving the purchase.')
  const supplier = input.supplierId ? database.suppliers.find((entry) => entry.id === input.supplierId) : null
  if (input.supplierId && !supplier) throw new Error('The selected supplier could not be found.')
  const receivingDate = dateOf(input.date ?? input.arrivalDate)
  const { batchNumber: generatedBatchNumber, supplierBillNumber } = supplier ? nextReceivingBatch(database, supplier, receivingDate) : { batchNumber: null, supplierBillNumber: 0 }
  const purchaseItems = input.items.map((item) => ({
    lineId: item.lineId || makeId('purchase-line'),
    productId: item.productId || null,
    productName: String(item.productName ?? item.name ?? item.code ?? item.articleNumber ?? '').trim(),
    code: String(item.code ?? item.articleNumber ?? '').trim(),
    batchNumber: item.batchNumber || generatedBatchNumber || '',
    size: String(item.size ?? '').trim(),
    season: String(item.season ?? '').trim(),
    rackLocation: String(item.rackLocation ?? item.location ?? '').trim(),
    quantity: positiveQuantity(item.quantity),
    unitCost: amountOf(item.unitCost ?? item.cost ?? 0),
    salePrice: amountOf(item.salePrice ?? 0),
    productType: item.productType === 'tan' ? 'tan' : 'suit',
    tanType: String(item.tanType || '').trim(),
    tanName: String(item.tanName || '').trim(),
    padNumber: String(item.padNumber || input.padNumber || '').trim(),
    metersPerTan: item.productType === 'tan' ? Number(item.metersPerTan ?? item.totalMeters) : undefined,
    buyPricePerMeter: item.productType === 'tan' ? Number(item.buyPricePerMeter) : undefined,
    salePricePerMeter: item.productType === 'tan' ? Number(item.salePricePerMeter) : undefined,
  }))
  for (const item of purchaseItems) if (item.productType === 'tan') {
    if (!item.tanType || !item.tanName) throw new Error('Tan type and name are required.')
    if (!Number.isFinite(item.metersPerTan) || item.metersPerTan <= 0) throw new Error('Tan length must be greater than zero meters per Tan.')
    if (!Number.isFinite(item.unitCost) || item.unitCost < 0 || !Number.isFinite(item.salePrice) || item.salePrice < 0) throw new Error('Tan prices must be valid and non-negative.')
    item.productName = item.tanName
    item.buyPricePerMeter = item.unitCost / item.metersPerTan
    item.salePricePerMeter = item.salePrice / item.metersPerTan
  }
  if (purchaseItems.some((item) => item.productId && !database.products.some((product) => product.id === item.productId))) throw new Error('A delivery item points to a stock product that no longer exists.')
  if (purchaseItems.some((item) => !item.productName && (!item.productId || !database.products.some((product) => product.id === item.productId)))) throw new Error('Each delivery item needs an existing product or a product name/article number.')
  const total = purchaseItems.reduce((sum, item) => sum + item.quantity * item.unitCost, 0)
  const cash = amountOf(input.payments?.cash ?? 0)
  const bank = amountOf(input.payments?.bank ?? input.payments?.bankTransfer ?? 0)
  const cheque = amountOf(input.payments?.cheque ?? 0)
  const chequeEntries = Array.isArray(input.cheques) ? input.cheques.map((entry) => ({
    number: String(entry.number || '').trim(),
    bank: String(entry.bank || '').trim(),
    amount: amountOf(entry.amount),
    issued: dateOf(entry.issued ?? input.arrivalDate ?? input.date),
    expectedClearanceDate: entry.expectedClearanceDate || '',
  })) : []
  if (cheque > 0 && !chequeEntries.length) throw new Error('Add at least one cheque for the cheque payment.')
  if (chequeEntries.some((entry) => !entry.number || !entry.bank || !entry.amount)) throw new Error('Each cheque needs a number, bank and positive amount.')
  if (chequeEntries.reduce((sum, entry) => sum + entry.amount, 0) > total + 0.005) throw new Error('Total cheque amount cannot exceed the purchase total.')
  if (chequeEntries.length && Math.abs(chequeEntries.reduce((sum, entry) => sum + entry.amount, 0) - cheque) > 0.005) throw new Error('Cheque entries must add up to the cheque payment amount.')
  if (cash + bank + cheque > total + 0.005) throw new Error('Combined payments cannot exceed the purchase total.')
  let bankDetails = null
  if (bank > 0 || input.bankDetails) {
    const bankName = typeof input.bankDetails?.bankName === 'string' ? input.bankDetails.bankName.trim() : ''
    const accountNumber = typeof input.bankDetails?.accountNumber === 'string' ? input.bankDetails.accountNumber.trim() : ''
    if (!bankName) throw new Error('Select a bank/account or enter a bank name for the bank payment.')
    bankDetails = { bankName, accountNumber, amount: bank }
  }
  const purchase = record('purchase', {
    batchNumber: generatedBatchNumber || input.items[0]?.batchNumber || '',
    supplierBillNumber,
    padNumber: String(input.padNumber ?? '').trim(),
    supplierId: supplier ? supplier.id : null,
    supplier: supplier ? supplier.name : 'No supplier',
    supplierCode: supplier ? (supplier.supplierCode || '') : '',
    ...(idempotencyKey ? { idempotencyKey } : {}),
    date: receivingDate,
    items: purchaseItems,
    total,
    payments: { cash, bank, cheque },
    bankDetails,
    cheques: chequeEntries,
    paid: cash + bank + cheque,
    due: Math.max(0, total - cash - bank - cheque),
  })
  let products = [...database.products]
  let stockMovements = database.stockMovements
  for (const item of purchaseItems) {
    const sameBatch = (entry) =>
      entry.supplierId === (supplier ? supplier.id : null) &&
      String(entry.batchNumber || '').trim().toLowerCase() === item.batchNumber.toLowerCase() &&
      item.productType !== 'tan'
    const sourceProduct = item.productId ? products.find((entry) => entry.id === item.productId) : null
    if (sourceProduct) {
      item.productName ||= sourceProduct.name
      item.code ||= sourceProduct.code
      item.size ||= sourceProduct.size || ''
      item.rackLocation ||= sourceProduct.rackLocation || ''
    }
    let product = item.productId
      ? products.find((entry) => entry.id === item.productId && sameBatch(entry))
      : products.find((entry) => item.code && entry.code?.toLowerCase() === item.code.toLowerCase() && sameBatch(entry))
    if (!product && item.productName) product = products.find((entry) => entry.name.toLowerCase() === item.productName.toLowerCase() && sameBatch(entry))
    if (!product && !item.productId && !item.code && isSuitPool({ name: item.productName, productType: item.productType })) product = products.find(isSuitPool)
    if (product) {
      item.productId = product.id
      products = products.map((entry) => entry.id === product.id ? {
        ...entry,
        stockQuantity: Number(entry.stockQuantity || 0) + item.quantity,
        averageCost: ((Number(entry.stockQuantity || 0) * Number(entry.averageCost || 0)) + (item.quantity * item.unitCost)) / (Number(entry.stockQuantity || 0) + item.quantity || 1),
        salePrice: item.salePrice || Number(entry.salePrice || 0),
        supplierId: supplier ? supplier.id : entry.supplierId ?? null,
        batchNumber: purchase.batchNumber,
        purchaseId: purchase.id,
        arrivalDate: purchase.date,
        size: item.size || entry.size || '',
        season: item.season || entry.season || '',
        rackLocation: item.rackLocation || entry.rackLocation,
        ...(item.productType === 'tan' ? { productType: 'tan', tanType: item.tanType, metersPerTan: item.metersPerTan, buyPricePerMeter: item.buyPricePerMeter, salePricePerMeter: item.salePricePerMeter, salePrice: item.salePrice } : {}),
      } : entry)
      stockMovements = addMovement({ ...database, stockMovements }, { productId: product.id, type: 'purchase', quantity: item.quantity, referenceId: purchase.id, date: purchase.date, note: purchase.batchNumber })
    } else {
      const newProduct = record('product', { name: item.productName, code: item.code || makeId('sku'), categoryId: null, size: item.size, season: item.season, stockQuantity: item.quantity, reservedQuantity: 0, defectiveQuantity: 0, averageCost: item.unitCost, salePrice: item.salePrice, supplierId: supplier ? supplier.id : null, batchNumber: item.batchNumber, rackLocation: item.rackLocation, active: true, ...(item.productType === 'tan' ? { productType: 'tan', tanType: item.tanType, metersPerTan: item.metersPerTan, buyPricePerMeter: item.buyPricePerMeter, salePricePerMeter: item.salePricePerMeter } : {}) })
      newProduct.purchaseId = purchase.id
      newProduct.arrivalDate = purchase.date
      products.push(newProduct)
      purchaseItems[purchaseItems.indexOf(item)] = { ...item, productId: newProduct.id }
      stockMovements = addMovement({ ...database, stockMovements }, { productId: newProduct.id, type: 'purchase', quantity: item.quantity, referenceId: purchase.id, date: purchase.date, note: purchase.batchNumber })
    }
  }
  for (const item of purchaseItems) item.productName = item.productName || products.find((product) => product.id === item.productId)?.name || ''
  purchase.items = purchaseItems
  let suppliers = database.suppliers
  if (purchase.due > 0 && supplier) suppliers = updateBalance(suppliers, supplier.id, purchase.due)
  let next = { ...database, products, suppliers, purchases: [purchase, ...database.purchases], stockMovements }
  if (cash > 0 && supplier) next = { ...next, payments: addPayment(next, { type: 'supplier-payment', method: 'cash', amount: cash, supplierId: supplier.id, referenceId: purchase.id, date: purchase.date }) }
  if (bank > 0 && supplier) next = { ...next, payments: addPayment(next, { type: 'supplier-payment', method: 'bank', amount: bank, bankDetails, supplierId: supplier.id, referenceId: purchase.id, date: purchase.date }) }
  if (cheque > 0 && supplier) next = { ...next, payments: addPayment(next, { type: 'supplier-payment', method: 'cheque', amount: cheque, supplierId: supplier.id, referenceId: purchase.id, date: purchase.date }), cheques: [...chequeEntries.map((entry) => record('cheque', { direction: 'given', partyType: 'supplier', partyId: supplier.id, party: supplier.name, ...entry, referenceId: purchase.id, sourceType: 'purchase', appliedToBalance: true, status: 'Pending' })), ...next.cheques] }
  next = { ...next, counters: { ...next.counters, ...(supplier ? { supplierReceivings: { ...next.counters?.supplierReceivings, [supplier.id]: supplierBillNumber } } : {}) }, auditHistory: addAudit(next, 'purchase', purchase.id, `Receive stock ${purchase.batchNumber} recorded`) }
  return { database: next, record: purchase }
}

export function createAccount(database, accountType, input) {
  const key = accountType === 'customer' ? 'customers' : accountType === 'supplier' ? 'suppliers' : null
  if (!key) throw new Error('Account type must be customer or supplier.')
  const name = String(input.name || '').trim()
  if (!name) throw new Error(`${accountType} name is required.`)
  if (database[key].some((entry) => entry.name.trim().toLowerCase() === name.toLowerCase())) throw new Error(`A ${accountType} with this name already exists.`)
  const supplierCode = accountType === 'supplier' ? String(input.supplierCode || '').trim().toUpperCase() : ''
  if (accountType === 'supplier' && supplierCode && database.suppliers.some((entry) => String(entry.supplierCode || '').trim().toUpperCase() === supplierCode)) throw new Error('A supplier with this code already exists.')
  const openingBalance = Number(input.openingBalance ?? 0)
  if (!Number.isFinite(openingBalance)) throw new Error('Opening balance must be a valid amount.')
  const account = record(accountType, { ...input, name, ...(accountType === 'supplier' ? { supplierCode } : {}), openingBalance, balance: openingBalance, active: true })
  const next = { ...database, [key]: [account, ...database[key]], auditHistory: addAudit(database, accountType, account.id, `${accountType} account created`) }
  return { database: next, record: account }
}

export function createProduct(database, input) {
  const name = String(input.name || '').trim()
  if (!name) throw new Error('Product name is required.')
  const code = String(input.code || '').trim()
  const batchNumber = String(input.batchNumber || '').trim().toLowerCase()
  const size = String(input.size || '').trim().toLowerCase()
  if (database.products.some((entry) => (code && entry.code?.toLowerCase() === code.toLowerCase() || entry.name.toLowerCase() === name.toLowerCase()) && String(entry.batchNumber || '').trim().toLowerCase() === batchNumber && String(entry.size || '').trim().toLowerCase() === size)) throw new Error('This product, batch, and size already exists.')
  const stockQuantity = nonnegativeWholeQuantity(input.stockQuantity ?? 0)
  const product = record('product', { ...input, name, code: code || makeId('sku'), batchNumber: String(input.batchNumber || '').trim(), size: String(input.size || '').trim(), stockQuantity, reservedQuantity: 0, defectiveQuantity: 0, averageCost: amountOf(input.averageCost ?? 0), salePrice: amountOf(input.salePrice ?? 0), active: true })
  const next = { ...database, products: [product, ...database.products], auditHistory: addAudit(database, 'product', product.id, `Product ${product.name} created`) }
  return { database: next, record: product }
}

export function createTanType(database, input) {
  const name = String(input.name || '').trim()
  if (!name) throw new Error('Tan type is required.')
  const existing = database.tanTypes || []
  if (existing.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) return { database, record: existing.find((entry) => entry.name.toLowerCase() === name.toLowerCase()) }
  const tanType = record('tan-type', { name, active: true })
  return { database: { ...database, tanTypes: [tanType, ...existing] }, record: tanType }
}

export function adjustStock(database, input) {
  const product = database.products.find((entry) => entry.id === input.productId)
  if (!product) throw new Error('Product could not be found.')
  const quantity = positiveQuantity(input.quantity)
  const direction = input.direction === 'remove' ? -1 : input.direction === 'add' ? 1 : 0
  if (!direction) throw new Error('Stock adjustment must add or remove stock.')
  const current = Number(product.stockQuantity || 0)
  if (direction < 0 && current - quantity < Number(product.reservedQuantity || 0)) throw new Error('Stock cannot be reduced below the amount reserved for held orders.')
  const result = record('adjustment', { productId: product.id, quantity: direction * quantity, reason: input.reason || '', date: dateOf(input.date) })
  const products = database.products.map((entry) => entry.id === product.id ? { ...entry, stockQuantity: current + direction * quantity } : entry)
  const stockMovements = addMovement(database, { productId: product.id, type: 'adjustment', quantity: result.quantity, referenceId: result.id, date: result.date, note: result.reason })
  const next = { ...database, products, stockMovements, auditHistory: addAudit(database, 'stock-adjustment', result.id, `Stock ${direction > 0 ? 'increased' : 'decreased'} for ${product.name}`) }
  return { database: next, record: result }
}

export function recordStockCountAudit(database, input) {
  const date = dateOf(input.date)
  const period = input.period === 'weekly' ? 'weekly' : 'monthly'
  const periodKey = period === 'monthly' ? date.slice(0, 7) : date
  if (!Array.isArray(input.items)) throw new Error('Review every stock item before saving the audit.')
  const submitted = new Map()
  for (const item of input.items) {
    if (!item?.productId || submitted.has(item.productId)) throw new Error('Each stock item must be included once in the audit.')
    submitted.set(item.productId, item.countedAvailable)
  }
  if (submitted.size !== database.products.length || database.products.some((product) => !submitted.has(product.id))) {
    throw new Error('Review every stock item before saving the audit.')
  }

  let working = database
  const items = []
  for (const product of database.products) {
    const countedAvailable = nonnegativeWholeQuantity(submitted.get(product.id))
    const reserved = Number(product.reservedQuantity || 0)
    const currentAvailable = Number(product.stockQuantity || 0) - reserved
    const difference = countedAvailable - currentAvailable
    if (difference) {
      working = adjustStock(working, {
        productId: product.id,
        direction: difference > 0 ? 'add' : 'remove',
        quantity: Math.abs(difference),
        date,
        reason: `Stock audit ${period} count correction`,
      }).database
    }
    items.push({
      productId: product.id,
      articleName: product.article || product.code || '',
      brandName: product.name,
      supplierId: product.supplierId || '',
      batchNumber: product.batchNumber || '',
      currentAvailable,
      countedAvailable,
      difference,
      costPerSuit: Number(product.averageCost || 0),
    })
  }
  const audit = record('stock-audit', { period, periodKey, date, items })
  const stockAudits = [...(working.stockAudits || []), audit]
  const next = { ...working, stockAudits, auditHistory: addAudit(working, 'stock-audit', audit.id, `${period} stock audit completed for ${date}`) }
  return { database: next, record: audit }
}

export function saveDailyRecord(database, input, actor = null) {
  const date = dateOf(input.date)
  const type = input.type === 'opening' ? 'opening' : 'closing'
  const branchId = normalizeBranchId(input.branchId)
  const amount = amountOf(input.amount)
  const existing = database.dailyClosings.find((entry) => entry.date === date && entry.type === type && recordMatchesBranch(entry, branchId))
  if (type === 'opening' && existing && actor && actor.role !== 'admin' && actor.permissions?.admin !== true) {
    const error = new Error('Only an administrator can edit a saved daily opening.')
    error.status = 403
    throw error
  }
  const counted = input.counted == null ? existing?.counted ?? null : amountOf(input.counted)
  const changed = Boolean(existing && (Number(existing.amount) !== amount || Number(existing.counted ?? existing.amount) !== Number(counted ?? amount) || String(existing.note || '') !== String(input.note || '')))
  if (existing?.finalized && changed && !String(input.correctionReason || '').trim()) throw new Error('Enter a correction reason to update a finalized daily record.')
  const correction = changed && existing?.finalized ? {
    date: now(),
    userId: String(actor?._id || ''),
    userName: actor?.name || '',
    reason: String(input.correctionReason).trim(),
    previous: { amount: existing.amount, counted: existing.counted, note: existing.note || '' },
    updated: { amount, counted, note: input.note || '' },
  } : null
  const dailyRecord = existing
    ? { ...existing, amount, counted, note: input.note || '', updatedAt: now(), updatedById: String(actor?._id || ''), updatedByName: actor?.name || '', ...(correction ? { correctionHistory: [...(existing.correctionHistory || []), correction] } : {}) }
    : record('daily', { date, branchId, type, amount, counted, note: input.note || '', ...(type === 'closing' && actor ? { finalized: true, closedAt: now(), closedById: String(actor._id), closedByName: actor.name || '' } : {}) })
  const dailyClosings = existing ? database.dailyClosings.map((entry) => entry.id === existing.id ? dailyRecord : entry) : [dailyRecord, ...database.dailyClosings]
  const description = correction ? `Daily ${type} corrected for ${date}: ${correction.reason}` : `Daily ${type} saved for ${date}`
  const next = { ...database, dailyClosings, auditHistory: addAudit(database, correction ? `daily-${type}-corrected` : `daily-${type}`, dailyRecord.id, description) }
  return { database: next, record: dailyRecord }
}

export function deleteDailyRecord(database, recordId) {
  const existing = database.dailyClosings.find((entry) => entry.id === recordId)
  if (!existing) throw new Error('Daily record could not be found.')
  if (existing.finalized) throw new Error('A finalized daily closing cannot be deleted. Record a correction with an audit reason instead.')
  if (existing.type === 'opening' && database.dailyClosings.some((entry) => entry.date === existing.date && entry.type === 'closing' && recordMatchesBranch(entry, existing.branchId))) {
    throw new Error('Delete the daily closing before deleting its opening.')
  }
  const next = {
    ...database,
    dailyClosings: database.dailyClosings.filter((entry) => entry.id !== recordId),
    auditHistory: addAudit(database, 'daily-record-deleted', existing.id, `Daily ${existing.type} deleted for ${existing.date}`),
  }
  return { database: next, record: existing }
}

export function saveSettings(database, settings) {
  if (settings.language != null && !['en', 'ur'].includes(settings.language)) throw new Error('Language must be English or Urdu.')
  const shopName = String(settings.shopName || '').trim()
  if (!shopName) throw new Error('Shop name is required.')
  const stockThreshold = Number(settings.stockThreshold)
  if (!Number.isInteger(stockThreshold) || stockThreshold < 0) throw new Error('Low-stock threshold must be a non-negative whole number.')
  const nextSettings = { ...database.settings, ...settings, shopName, stockThreshold: String(stockThreshold), receiptFooter: String(settings.receiptFooter || '').trim() }
  const next = { ...database, settings: nextSettings, auditHistory: addAudit(database, 'settings', 'shop', 'Shop settings updated') }
  return { database: next, record: nextSettings }
}

export function createClaim(database, input) {
  const quantity = positiveQuantity(input.quantity)
  if (!input.description?.trim() && !input.reason?.trim()) throw new Error('Enter a reason or description for the claim.')
  let alreadyDefective = 0
  if (input.productId) {
    const product = database.products.find((entry) => entry.id === input.productId)
    if (!product) throw new Error('The claimed product could not be found.')
    const pendingClaimQuantity = database.claims.filter((claim) => claim.productId === input.productId && claim.status === 'Pending').reduce((sum, claim) => sum + Number(claim.quantity || 0), 0)
    alreadyDefective = Math.min(quantity, Math.max(0, Number(product.defectiveQuantity || 0) - pendingClaimQuantity))
    const toQuarantine = quantity - alreadyDefective
    if (Number(product.stockQuantity || 0) - Number(product.reservedQuantity || 0) < toQuarantine) throw new Error('Claim quantity exceeds available and defective stock.')
  }
  if (input.supplierId && !database.suppliers.some((supplier) => supplier.id === input.supplierId)) throw new Error('The claim supplier could not be found.')
  const claimedProduct = database.products.find((entry) => entry.id === input.productId)
  const claim = record('claim', { ...input, amount: quantity * Number(claimedProduct?.averageCost || 0), description: String(input.description || input.reason).trim(), quantity, date: dateOf(input.date), status: 'Pending' })
  let products = database.products
  let stockMovements = database.stockMovements
  if (claim.productId) {
    const toQuarantine = quantity - alreadyDefective
    products = products.map((entry) => entry.id === claim.productId ? { ...entry, stockQuantity: Number(entry.stockQuantity || 0) - toQuarantine, defectiveQuantity: Number(entry.defectiveQuantity || 0) + toQuarantine } : entry)
    stockMovements = addMovement(database, { productId: claim.productId, type: 'defect-claim', quantity: -quantity, referenceId: claim.id, date: claim.date, note: claim.description })
  }
  const next = { ...database, products, stockMovements, claims: [claim, ...database.claims], auditHistory: addAudit(database, 'claim', claim.id, 'Defect or claim recorded') }
  return { database: next, record: claim }
}

export function updateClaimStatus(database, claimId, status, resolution = '') {
  if (!['Approved', 'Rejected', 'Resolved', 'Replacement'].includes(status)) throw new Error('Choose an approved, rejected, resolved, or replacement status.')
  const claim = database.claims.find((entry) => entry.id === claimId)
  if (!claim) throw new Error('Claim could not be found.')
  if (claim.status === status) return { database, record: claim }
  if (claim.status !== 'Pending' && claim.status !== status) throw new Error('Only pending claims can change status.')
  const updated = { ...claim, status, resolution, updatedAt: now(), financialStatus: status === 'Rejected' ? 'rejected' : status === 'Approved' || status === 'Replacement' ? 'credited' : claim.financialStatus || 'pending', physicalStatus: status === 'Replacement' ? 'replaced' : status === 'Rejected' ? 'rejected' : status === 'Approved' ? 'dispatched' : claim.physicalStatus || 'quarantine' }
  const suppliers = (status === 'Approved' || status === 'Replacement') && claim.supplierId ? updateBalance(database.suppliers, claim.supplierId, -Number(claim.amount || 0)) : database.suppliers
  let products = database.products
  let stockMovements = database.stockMovements
  if ((status === 'Approved' || status === 'Replacement') && claim.productId) {
    products = products.map((product) => product.id === claim.productId ? {
      ...product,
      defectiveQuantity: Math.max(0, Number(product.defectiveQuantity || 0) - claim.quantity),
      stockQuantity: status === 'Replacement' ? Number(product.stockQuantity || 0) + claim.quantity : Number(product.stockQuantity || 0),
    } : product)
    stockMovements = addMovement(database, { productId: claim.productId, type: status === 'Replacement' ? 'claim-replacement' : 'approved-claim', quantity: status === 'Replacement' ? claim.quantity : -claim.quantity, referenceId: claim.id, date: dateOf(), note: claim.description })
  }
  const next = { ...database, products, stockMovements, suppliers, claims: database.claims.map((entry) => entry.id === claimId ? updated : entry), auditHistory: addAudit(database, 'claim-status', claimId, `Claim marked ${status.toLowerCase()}`) }
  return { database: next, record: updated }
}

export function runDatabaseCommand(database, command, input = {}, context = {}) {
  const branchId = normalizeBranchId(context.branchId || context.actor?.branchId || database.business?.branchId)
  const businessDate = context.businessDate || businessDateString()
  switch (command) {
    case 'create-sale': return createSale(database, { ...input, date: billDate(input.date, businessDate), branchId })
    case 'receive-purchase': return receivePurchase(database, input)
    case 'customer-return': return processCustomerReturn(database, input)
    case 'supplier-return': return processSupplierReturn(database, input)
    case 'account-payment': return recordAccountPayment(database, input)
    case 'balance-adjustment': return recordBalanceAdjustment(database, input)
    case 'expense': return recordExpense(database, input)
    case 'cheque-replace': return replaceCheque(database, input, context.actor)
    case 'cheque-settle-replace': return settleAndReplaceCheque(database, input, context.actor)
    case 'delete-cheque': return deleteCheque(database, input, context.actor)
    case 'remove-account': return removeAccount(database, input)
    case 'archive-product': return archiveProduct(database, input)
    case 'defective-stock': return addDefectiveStock(database, input)
    case 'update-purchase': return updatePurchase(database, input)
    case 'cheque-status': return input.status === 'Paid by other method' ? settleChequeOutside(database, input, context.actor) : updateChequeStatus(database, input.chequeId, input.status, { actor: context.actor, remarks: input.remarks, bounceDate: input.bounceDate, bounceReason: input.bounceReason, bankCharges: input.bankCharges })
    case 'cheque-details': return updateChequeDetails(database, input, context.actor)
    case 'hold-order': return recordHeldOrder(database, input)
    case 'release-held-order': return releaseHeldOrder(database, input.heldId, 'resumed')
    case 'discard-held-order': return releaseHeldOrder(database, input.heldId, 'discarded')
    case 'create-customer': return createAccount(database, 'customer', input)
    case 'create-supplier': return createAccount(database, 'supplier', input)
    case 'create-product': return createProduct(database, input)
    case 'create-tan-type': return createTanType(database, input)
    case 'adjust-stock': return adjustStock(database, input)
    case 'stock-audit': return recordStockCountAudit(database, input)
    case 'daily-record': return saveDailyRecord(database, { ...input, branchId }, context.actor)
    case 'delete-daily-record': return deleteDailyRecord(database, input.recordId)
    case 'create-bank-account': return createBankAccount(database, input, context.actor)
    case 'update-bank-account': return updateBankAccount(database, input, context.actor)
    case 'bank-transaction': return recordBankTransaction(database, input, context.actor)
    case 'save-bank-balances': return saveBankBalances(database, input, context.actor)
    case 'save-settings': return saveSettings(database, input)
    case 'create-claim': return createClaim(database, input)
    case 'claim-status': return updateClaimStatus(database, input.claimId, input.status, input.resolution)
    case 'claim-update': return updateClaimDetails(database, input)
    case 'create-cheque-series': return createChequeSeries(database, input, context.actor)
    case 'delete-cheque-series': return deleteChequeSeries(database, input, context.actor)
    case 'create-cheque': return createManualCheque(database, input, context.actor)
    case 'partial-deliver-held-order': {
      return partialDeliverHeldOrder(database, { ...input, date: businessDate, branchId })
    }
    case 'complete-held-order': {
      return completeHeldOrder(database, { ...input, date: businessDate, branchId })
    }
    case 'finance': return recordFinanceEntry(database, input)
    case 'bulk-recovery': return bulkAccountRecovery(database, input)
    case 'create-installment': return createInstallmentPlan(database, input)
    case 'installment-payment': return receiveInstallmentPayment(database, input)
    case 'update-product': return updateProductDetails(database, input)
    case 'update-account': return updateAccountDetails(database, input)
    case 'update-sale-receipt': return updateSaleReceiptDetails(database, input)
    case 'update-sale-bill': return updateSaleBill(database, input)
    case 'restore-backup': return { database: validateBackup(input.backup || input), record: { restored: true } }
    default: throw new Error(`Unknown database command: ${command}`)
  }
}

export function processCustomerReturn(database, input) {
  const sale = database.sales.find((entry) => entry.id === input.saleId)
  if (!sale) throw new Error('Choose the original sale for this return.')
  const originalItem = input.lineId ? sale.items.find((item) => item.lineId === input.lineId) : sale.items.find((item) => item.productId === input.productId || item.code === input.code || item.name.toLowerCase() === String(input.code || input.name || '').toLowerCase())
  if (!originalItem) throw new Error('That item is not on the selected sale.')
  const quantity = positiveQuantity(input.quantity)
  const returnKey = originalItem.lineId || originalItem.productId
  const alreadyReturned = database.returns.filter((entry) => entry.saleId === sale.id && (entry.lineId || entry.productId) === returnKey).reduce((sum, entry) => sum + entry.quantity, 0)
  const soldQuantity = originalItem.lineId ? originalItem.quantity : sale.items.filter((item) => item.productId === originalItem.productId).reduce((sum, item) => sum + item.quantity, 0)
  if (alreadyReturned + quantity > soldQuantity) throw new Error('Return quantity exceeds the amount sold and not yet returned.')
  const amount = returnRefundAmount(sale, originalItem, quantity, alreadyReturned)
  const condition = input.condition || 'sellable'
  const refundType = input.refundType || (sale.customerId ? 'khata' : 'cash')
  if (refundType === 'khata' && !sale.customerId) throw new Error('This bill has no customer khata. Choose a cash refund.')
  const result = record('return', { saleId: sale.id, saleNumber: sale.number, customerId: sale.customerId, productId: originalItem.productId, lineId: originalItem.lineId, code: originalItem.code, itemName: originalItem.name, productType: originalItem.productType || 'suit', tanType: originalItem.tanType || '', batchNumber: originalItem.batchNumber || '', metersPerTan: originalItem.metersPerTan, quantity, unitPrice: originalItem.unitPrice, unitCostAtSale: Number(originalItem.unitCostAtSale || 0), amount, condition, refundType, date: dateOf(input.date) })
  let products = database.products
  let stockMovements = database.stockMovements
  if (condition === 'sellable' || condition === 'Sellable stock') {
    products = products.map((product) => product.id === originalItem.productId ? { ...product, stockQuantity: Number(product.stockQuantity || 0) + quantity } : product)
    stockMovements = addMovement({ ...database, stockMovements }, { productId: originalItem.productId, type: 'customer-return', quantity, referenceId: result.id, date: result.date, note: sale.number })
  } else {
    products = products.map((product) => product.id === originalItem.productId ? { ...product, defectiveQuantity: Number(product.defectiveQuantity || 0) + quantity } : product)
    stockMovements = addMovement({ ...database, stockMovements }, { productId: originalItem.productId, type: 'customer-return-defective', quantity, referenceId: result.id, date: result.date, note: sale.number })
  }
  const customers = sale.customerId && result.refundType === 'khata' ? updateBalance(database.customers, sale.customerId, -amount) : database.customers
  let next = { ...database, products, customers, returns: [result, ...database.returns], stockMovements }
  if (result.refundType === 'cash') next = { ...next, payments: addPayment(next, { type: 'customer-refund', method: 'cash', amount, customerId: sale.customerId, referenceId: result.id, date: result.date }) }
  next = { ...next, auditHistory: addAudit(next, 'customer-return', result.id, `Return linked to ${sale.number || sale.id}`) }
  return { database: next, record: result }
}

export function processSupplierReturn(database, input) {
  const purchase = database.purchases.find((entry) => entry.id === input.purchaseId)
  if (!purchase) throw new Error('Choose the original purchase for this supplier return.')
  const originalItem = input.purchaseItemId ? purchase.items.find((item) => item.lineId === input.purchaseItemId) : purchase.items.find((item) => item.productId === input.productId || item.code === input.code)
  if (!originalItem) throw new Error('That item is not on the selected purchase.')
  const quantity = positiveQuantity(input.quantity)
  const returnKey = originalItem.lineId || originalItem.productId
  const alreadyReturned = database.supplierReturns.filter((entry) => entry.purchaseId === purchase.id && (entry.purchaseItemId || entry.productId) === returnKey).reduce((sum, entry) => sum + entry.quantity, 0)
  const receivedQuantity = originalItem.lineId ? originalItem.quantity : purchase.items.filter((item) => item.productId === originalItem.productId).reduce((sum, item) => sum + item.quantity, 0)
  if (alreadyReturned + quantity > receivedQuantity) throw new Error('Return quantity exceeds the amount received and not yet returned.')
  const product = database.products.find((entry) => entry.id === originalItem.productId)
  if (!product || Number(product.stockQuantity || 0) - Number(product.reservedQuantity || 0) < quantity) throw new Error('There is not enough unreserved stock to return this item.')
  const result = record('supplier-return', { purchaseId: purchase.id, purchaseItemId: originalItem.lineId, supplierId: purchase.supplierId, productId: product.id, code: originalItem.code, itemName: originalItem.productName, quantity, amount: quantity * originalItem.unitCost, date: dateOf(input.date), reason: input.reason || '' })
  const products = database.products.map((entry) => entry.id === product.id ? { ...entry, stockQuantity: Number(entry.stockQuantity) - quantity } : entry)
  const suppliers = updateBalance(database.suppliers, purchase.supplierId, -result.amount)
  result.batchNumber = receivingLabel(purchase)
  const stockMovements = addMovement(database, { productId: product.id, type: 'supplier-return', quantity: -quantity, referenceId: result.id, date: result.date, note: `${result.batchNumber}${input.reason ? ` · ${input.reason}` : ''}` })
  const next = { ...database, products, suppliers, supplierReturns: [result, ...database.supplierReturns], stockMovements, auditHistory: addAudit(database, 'supplier-return', result.id, `Return linked to receiving ${result.batchNumber}`) }
  return { database: next, record: result }
}

// A correction to a customer's khata that is neither a bill nor a payment.
export function recordBalanceAdjustment(database, input) {
  const customer = database.customers.find((entry) => entry.id === input.customerId)
  if (!customer) throw new Error('The customer account could not be found.')
  const idempotencyKey = String(input.idempotencyKey || '')
  const saved = idempotencyKey && database.accountAdjustments.find((entry) => entry.idempotencyKey === idempotencyKey && entry.customerId === customer.id)
  if (saved) return { database, record: saved }
  const amount = amountOf(input.amount)
  if (!amount) throw new Error('Enter an amount greater than zero.')
  if (!['debit', 'credit'].includes(input.direction)) throw new Error('Choose whether this entry adds to or reduces the amount due.')
  const reason = String(input.reason || '').trim()
  if (!reason) throw new Error('Explain why you are adding this balance entry.')
  const adjustment = record('balance-adjustment', { customerId: customer.id, amount, direction: input.direction, reason, date: dateOf(input.date), idempotencyKey })
  const next = {
    ...database,
    customers: updateBalance(database.customers, customer.id, input.direction === 'debit' ? amount : -amount),
    accountAdjustments: [adjustment, ...database.accountAdjustments],
    auditHistory: addAudit(database, 'customer-balance-adjustment', adjustment.id, `Balance entry of Rs. ${amount} ${input.direction === 'debit' ? 'added to' : 'taken off'} ${customer.name}: ${reason}`),
  }
  return { database: next, record: adjustment }
}

export function recordAccountPayment(database, input) {
  const idempotencyKey = String(input.idempotencyKey || '')
  const alreadySaved = idempotencyKey && (database.payments.find((entry) => entry.idempotencyKey === idempotencyKey) || database.cheques.find((entry) => entry.idempotencyKey === idempotencyKey))
  if (alreadySaved) return { database, record: alreadySaved }
  const amount = amountOf(input.amount)
  if (!amount) throw new Error('Payment amount must be greater than zero.')
  const isCustomer = input.accountType === 'customer'
  if (!isCustomer && input.accountType !== 'supplier') throw new Error('Account type must be customer or supplier.')
  const accountRows = isCustomer ? database.customers : database.suppliers
  const account = accountRows.find((entry) => entry.id === input.accountId)
  if (!account) throw new Error(`The ${input.accountType} account could not be found.`)
  const method = input.method || 'cash'
  if (!['cash', 'bank', 'cheque'].includes(method)) throw new Error('Payment method must be cash, bank, or cheque.')
  const payment = record('payment', { type: isCustomer ? 'customer-payment' : 'supplier-payment', accountType: input.accountType, method, amount, customerId: isCustomer ? account.id : undefined, supplierId: isCustomer ? undefined : account.id, referenceId: input.referenceId || '', date: dateOf(input.date), note: input.note || '', ...(method === 'bank' && input.bankDetails ? { bankDetails: input.bankDetails } : {}), ...(idempotencyKey ? { idempotencyKey } : {}) })
  const rows = method === 'cheque' ? accountRows : updateBalance(accountRows, account.id, -amount)
  let next = { ...database, [isCustomer ? 'customers' : 'suppliers']: rows, payments: method === 'cheque' ? database.payments : [payment, ...database.payments] }
  if (method === 'cheque') next = { ...next, cheques: [record('cheque', { direction: isCustomer ? 'received' : 'given', partyType: input.accountType, partyId: account.id, party: account.name, amount, number: input.cheque?.number || '', issued: dateOf(input.date), bank: input.cheque?.bank || '', referenceId: payment.id, status: 'Pending', ...(idempotencyKey ? { idempotencyKey } : {}) }), ...next.cheques] }
  next = { ...next, auditHistory: addAudit(next, payment.type, payment.id, `${input.accountType} payment recorded`) }
  return { database: next, record: payment }
}

export function recordExpense(database, input) {
  const amount = amountOf(input.amount)
  if (amount <= 0) throw new Error('Expense amount must be greater than zero.')
  const method = input.method || 'cash'
  const expense = record('expense', { category: input.category || 'Other', amount, date: dateOf(input.date), description: input.description || '', paidTo: input.paidTo || '', method, account: input.account || method })
  const next = { ...database, expenses: [expense, ...database.expenses], auditHistory: addAudit(database, 'expense', expense.id, `${expense.category} expense recorded`) }
  return { database: next, record: expense }
}

export function updateChequeStatus(database, chequeId, status, options = {}) {
  const allowedStatuses = ['Pending', 'Deposited / Presented', 'Under Clearing', 'Cleared', 'Returned', 'Cancelled', 'Bounced', 'Bounced / Dishonoured', 'Rescheduled', 'Replaced']
  if (!allowedStatuses.includes(status)) throw new Error('Choose a valid cheque transaction status.')
  const cheque = database.cheques.find((entry) => entry.id === chequeId)
  if (!cheque) throw new Error('Cheque could not be found.')
  if (cheque.status === status) return { database, record: cheque }
  const remaining = money(Number(cheque.amount || 0) - Number(cheque.paidOutsideChequeAmount || 0))
  const previousStatus = cheque.status || 'Pending'
  const pendingStatuses = ['Pending', 'Deposited / Presented', 'Under Clearing', 'Rescheduled']
  const bounced = ['Returned', 'Bounced', 'Bounced / Dishonoured'].includes(status)
  if (status === 'Cancelled' && !pendingStatuses.includes(previousStatus)) throw new Error('Only unresolved cheques can be cancelled.')
  if (status === 'Cleared' && !pendingStatuses.includes(previousStatus)) throw new Error(`Cannot clear a ${previousStatus.toLowerCase()} cheque.`)
  if (bounced && !pendingStatuses.includes(previousStatus) && previousStatus !== 'Cleared') throw new Error(`Cannot bounce a ${previousStatus.toLowerCase()} cheque.`)
  const timestamp = now()
  const historyEntry = {
    previousStatus,
    status,
    date: timestamp,
    userId: String(options.actor?._id || ''),
    userName: options.actor?.name || '',
    remarks: String(options.remarks || '').trim(),
  }
  const updated = {
    ...cheque,
    status,
    statusHistory: [...(cheque.statusHistory || []), historyEntry],
    ...(status === 'Cleared' ? { clearedAt: timestamp, actualClearanceDate: dateOf() } : {}),
    ...(status === 'Cancelled' ? { cancelledAt: timestamp } : {}),
    ...(bounced ? {
      bounceDate: options.bounceDate || dateOf(),
      bounceReason: String(options.bounceReason || options.remarks || '').trim(),
      bankCharges: Number(options.bankCharges || 0),
    } : {}),
  }
  let next = { ...database, cheques: database.cheques.map((entry) => entry.id === chequeId ? updated : entry) }
  if (status === 'Cleared' && !cheque.appliedToBalance) {
    if (cheque.partyType === 'customer' && cheque.partyId) next = { ...next, customers: updateBalance(next.customers, cheque.partyId, -remaining) }
    if (cheque.partyType === 'supplier' && cheque.partyId) next = { ...next, suppliers: updateBalance(next.suppliers, cheque.partyId, -remaining) }
    next = { ...next, cheques: next.cheques.map((entry) => entry.id === chequeId ? { ...entry, appliedToBalance: true } : entry), payments: addPayment(next, { type: cheque.partyType === 'customer' ? 'customer-payment' : 'supplier-payment', method: 'cheque-cleared', amount: remaining, customerId: cheque.partyType === 'customer' ? cheque.partyId : undefined, supplierId: cheque.partyType === 'supplier' ? cheque.partyId : undefined, referenceId: cheque.referenceId, date: dateOf() }) }
  }
  // A cheque already taken off the balance puts its money back when it is not paid after all,
  // whether it had cleared or was still waiting.
  if ((bounced || status === 'Cancelled') && cheque.appliedToBalance && remaining > 0) {
    if (cheque.partyType === 'customer' && cheque.partyId) next = { ...next, customers: updateBalance(next.customers, cheque.partyId, remaining) }
    if (cheque.partyType === 'supplier' && cheque.partyId) next = { ...next, suppliers: updateBalance(next.suppliers, cheque.partyId, remaining) }
    next = { ...next, cheques: next.cheques.map((entry) => entry.id === chequeId ? { ...entry, appliedToBalance: false } : entry), payments: addPayment(next, { type: 'cheque-reversal', method: 'cheque-returned', amount: remaining, customerId: cheque.partyType === 'customer' ? cheque.partyId : undefined, supplierId: cheque.partyType === 'supplier' ? cheque.partyId : undefined, referenceId: cheque.referenceId, date: dateOf() }) }
  }
  const auditHistory = [...next.auditHistory, record('audit', { type: 'cheque-status', referenceId: cheque.id, description: `Cheque marked ${status.toLowerCase()}${historyEntry.remarks ? `: ${historyEntry.remarks}` : ''}`, date: timestamp, userId: historyEntry.userId, userName: historyEntry.userName })]
  next = { ...next, auditHistory }
  return { database: next, record: next.cheques.find((entry) => entry.id === chequeId) }
}

export function updateChequeDetails(database, input, actor = null) {
  const cheque = database.cheques.find((entry) => entry.id === input.chequeId)
  if (!cheque) throw new Error('Cheque could not be found.')
  const dueDate = String(input.expectedClearanceDate ?? cheque.expectedClearanceDate ?? '').slice(0, 10)
  if (dueDate && Number.isNaN(Date.parse(`${dueDate}T00:00:00Z`))) throw new Error('Enter a valid expected clearance date.')
  const oldDate = cheque.expectedClearanceDate || ''
  const changedDate = dueDate !== oldDate
  const remark = String(input.remarks || '').trim()
  if (changedDate && !remark) throw new Error('Enter a reason when rescheduling a cheque.')
  const timestamp = now()
  const updated = {
    ...cheque,
    expectedClearanceDate: dueDate,
    notes: input.notes == null ? cheque.notes || '' : String(input.notes).trim(),
    followUpNote: input.followUpNote == null ? cheque.followUpNote || '' : String(input.followUpNote).trim(),
    ...(changedDate ? {
      status: ['Pending', 'Deposited / Presented', 'Under Clearing'].includes(cheque.status) ? 'Rescheduled' : cheque.status,
      rescheduleCount: Number(cheque.rescheduleCount || 0) + 1,
      rescheduleHistory: [...(cheque.rescheduleHistory || []), { previousDate: oldDate, updatedDate: dueDate, date: timestamp, reason: remark, userId: String(actor?._id || ''), userName: actor?.name || '' }],
      statusHistory: [...(cheque.statusHistory || []), { previousStatus: cheque.status || 'Pending', status: 'Rescheduled', date: timestamp, userId: String(actor?._id || ''), userName: actor?.name || '', remarks: remark }],
    } : {}),
  }
  const next = { ...database, cheques: database.cheques.map((entry) => entry.id === cheque.id ? updated : entry), auditHistory: [...database.auditHistory, record('audit', { type: changedDate ? 'cheque-rescheduled' : 'cheque-follow-up', referenceId: cheque.id, description: changedDate ? `Cheque rescheduled from ${oldDate} to ${dueDate}: ${remark}` : `Cheque follow-up updated${remark ? `: ${remark}` : ''}`, date: timestamp, userId: String(actor?._id || ''), userName: actor?.name || '' })] }
  return { database: next, record: updated }
}

export function recordHeldOrder(database, input) {
  if (!Array.isArray(input.items) || input.items.length === 0) throw new Error('A held order must contain at least one item.')
  const kind = String(input.kind || input.orderKind || 'held')
  if (!['held', 'draft', 'quotation', 'reservation'].includes(kind)) throw new Error('Order kind must be held, draft, quotation, or reservation.')
  const items = input.items.map((item) => {
    const quantity = positiveQuantity(item.quantity)
    if (item.isReturn || item.returnQuantity) return { ...item, lineId: item.lineId || makeId('held-line'), quantity, remainingQuantity: quantity }
    if (isBulkSuit(item)) return { ...item, bulkItem: true, lineId: item.lineId || makeId('held-line'), productId: null, quantity, remainingQuantity: quantity }
    const product = getProduct(database.products, item)
    return { ...item, lineId: item.lineId || makeId('held-line'), productId: product.id, name: product.name, code: product.code, quantity, remainingQuantity: quantity }
  })
  const reservesStock = kind !== 'quotation'
  const held = record('held', { ...input, items, kind, status: 'held', date: dateOf(input.date) })
  const products = reservesStock ? database.products.map((product) => {
    const heldQuantity = items.filter((item) => !item.isReturn && !item.returnQuantity && item.productId === product.id).reduce((sum, item) => sum + item.quantity, 0)
    if (!heldQuantity) return product
    if (Number(product.stockQuantity || 0) - Number(product.reservedQuantity || 0) < heldQuantity) throw new Error(`Not enough stock to reserve ${product.name}.`)
    return { ...product, reservedQuantity: Number(product.reservedQuantity || 0) + heldQuantity }
  }) : database.products
  const next = { ...database, products, heldOrders: [held, ...database.heldOrders], auditHistory: addAudit(database, 'held-order', held.id, kind === 'quotation' ? 'Quotation saved' : 'Order held and stock reserved') }
  return { database: next, record: held }
}

export function releaseHeldOrder(database, heldId, disposition = 'resumed') {
  const held = database.heldOrders.find((entry) => entry.id === heldId)
  if (!held) throw new Error('Held order could not be found.')
  const products = held.kind === 'quotation' ? database.products : database.products.map((product) => {
    const quantity = held.items.filter((item) => !item.isReturn && !item.returnQuantity && !item.bulkItem && (item.productId ? item.productId === product.id : legacyHeldItemMatches(database.products, item, product))).reduce((sum, item) => sum + Number(item.remainingQuantity ?? item.quantity), 0)
    return quantity ? { ...product, reservedQuantity: Math.max(0, Number(product.reservedQuantity || 0) - quantity) } : product
  })
  const next = { ...database, products, heldOrders: database.heldOrders.filter((entry) => entry.id !== heldId), auditHistory: addAudit(database, `held-order-${disposition}`, held.id, `Held order ${disposition}`) }
  return { database: next, record: held }
}

function legacyHeldItemMatches(products, item, product) {
  const code = String(item.code || '').trim().toLowerCase()
  if (code) {
    const matches = products.filter((entry) => entry.code?.trim().toLowerCase() === code)
    return matches.length === 1 && matches[0].id === product.id
  }
  const name = String(item.name || '').trim().toLowerCase()
  const matches = products.filter((entry) => entry.name?.trim().toLowerCase() === name)
  return matches.length === 1 && matches[0].id === product.id
}

// The cash the drawer starts the day with: the amount entered for that day, or else what the last
// counted (or entered) day left behind plus every cash movement since.
export function openingCashFor(database, date) {
  const records = (database.dailyClosings || []).filter((entry) => entry.type === 'opening' || entry.type === 'closing')
  const own = records.find((entry) => entry.type === 'opening' && String(entry.date).slice(0, 10) === date)
  if (own) return Number(own.amount || 0)
  const last = records.filter((entry) => String(entry.date).slice(0, 10) < date)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || (a.type === 'closing' ? -1 : 1))[0]
  if (!last) return 0
  const start = String(last.date).slice(0, 10)
  const days = new Set([...database.sales, ...database.payments, ...(database.expenses || []), ...(database.financeEntries || []), ...(database.bankTransactions || [])].map((entry) => String(entry.date || '').slice(0, 10)).filter((day) => day > start && day < date))
  let cash = last.type === 'closing' ? Number(last.counted ?? last.amount ?? 0) : calculateDailyClosing(database, start, Number(last.amount || 0)).expectedCash
  for (const day of [...days].sort()) cash = calculateDailyClosing(database, day, cash).expectedCash
  return cash
}
export function calculateDailyClosing(database, date, carriedCash = null) {
  const dateOnly = (value) => String(value || '').slice(0, 10)
  const sameDate = (entry) => dateOnly(entry.date) === date
  const opening = carriedCash ?? openingCashFor(database, date)
  const sumPayment = (predicate) => database.payments.filter((entry) => sameDate(entry) && predicate(entry)).reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  const salesOnDate = database.sales.filter((sale) => dateOnly(sale.date) === date)
  const salePaymentTotal = (method) => salesOnDate.reduce((sum, sale) => {
    const payments = sale.payments || {}
    return sum + (method === 'bank' ? Number(payments.bank ?? payments.bankTransfer ?? 0) : Number(payments[method] || 0))
  }, 0)
  const linkedSalePaymentTotal = (method) => sumPayment((entry) => entry.type === 'customer-payment' && entry.method === method && salesOnDate.some((sale) => sale.id === entry.referenceId && !sale.payments))
  const cashSales = salePaymentTotal('cash') + linkedSalePaymentTotal('cash')
  const bankSales = salePaymentTotal('bank') + linkedSalePaymentTotal('bank')
  const chequeSales = salePaymentTotal('cheque') + linkedSalePaymentTotal('cheque')
  const creditSales = salesOnDate.reduce((sum, sale) => sum + Number(sale.payments?.credit ?? sale.payments?.khata ?? Math.max(0, Number(sale.total || 0) - Number(sale.payments?.cash || 0) - Number(sale.payments?.bank || sale.payments?.bankTransfer || 0) - Number(sale.payments?.cheque || 0))), 0)
  const customerPayments = sumPayment((entry) => entry.type === 'customer-payment' && entry.method === 'cash' && !database.sales.some((sale) => sale.id === entry.referenceId))
  const supplierPayments = sumPayment((entry) => entry.type === 'supplier-payment' && entry.method === 'cash')
  const expensesOnDate = database.expenses.filter(sameDate)
  const expenseTotal = expensesOnDate.reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  const cashExpenses = expensesOnDate.filter((entry) => entry.method === 'cash').reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  const bankExpenses = expensesOnDate.filter((entry) => entry.method === 'bank').reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  const chequeExpenses = expensesOnDate.filter((entry) => entry.method === 'cheque').reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  const cashRefunds = sumPayment((entry) => entry.type === 'customer-refund' && entry.method === 'cash')
  const cashOtherReceipts = (database.financeEntries || []).filter((entry) => sameDate(entry) && entry.type === 'capital' && entry.method === 'cash').reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  const bankTransactions = (database.bankTransactions || []).filter((entry) => sameDate(entry))
  const cashWithdrawals = bankTransactions.filter((entry) => entry.type === 'withdrawal' && entry.destination === 'cash').reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  const cashDeposits = bankTransactions.filter((entry) => entry.type === 'deposit' && entry.source === 'cash').reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  const expectedCash = money(opening + cashSales + customerPayments + cashOtherReceipts + cashWithdrawals - supplierPayments - cashExpenses - cashRefunds - cashDeposits)
  return { date, opening, cashSales, bankSales, chequeSales, creditSales, customerPayments, cashOtherReceipts, supplierPayments, expenseTotal, cashExpenses, bankExpenses, chequeExpenses, cashRefunds, cashWithdrawals, cashDeposits, expectedCash }
}

export function calculateBankBalanceSummary(database, date) {
  const accounts = database.bankAccounts || []
  const transactions = database.bankTransactions || []
  const records = database.bankBalanceRecords || []
  const rows = accounts.map((account) => {
    const accountRecords = records.filter((entry) => entry.accountId === account.id && entry.date < date)
      .sort((left, right) => right.date.localeCompare(left.date) || String(right.createdAt).localeCompare(String(left.createdAt)))
    const previous = accountRecords[0] || null
    const baseline = Number(previous?.closingBalance ?? account.openingBalance ?? 0)
    const fromDate = previous?.date || ''
    let expectedBalance = baseline
    for (const transaction of transactions) {
      if (transaction.date > date || transaction.date <= fromDate) continue
      const amount = Number(transaction.amount || 0)
      if (transaction.accountId === account.id) {
        if (transaction.type === 'withdrawal' || transaction.type === 'transfer') expectedBalance -= amount
        if (transaction.type === 'deposit') expectedBalance += amount
      }
      if (['transfer', 'withdrawal'].includes(transaction.type) && transaction.destination === 'account' && transaction.destinationAccountId === account.id) expectedBalance += amount
    }
    expectedBalance = money(expectedBalance)
    const dayRecord = records.filter((entry) => entry.accountId === account.id && entry.date === date)
      .sort((left, right) => Number(right.revision || 0) - Number(left.revision || 0) || String(right.createdAt).localeCompare(String(left.createdAt)))[0]
    const currentBalance = Number(dayRecord?.closingBalance ?? expectedBalance)
    return {
      accountId: account.id,
      name: account.name,
      active: account.active !== false,
      previousBalance: money(previous?.closingBalance ?? account.openingBalance ?? 0),
      expectedBalance,
      currentBalance: money(currentBalance),
      difference: dayRecord ? money(currentBalance - Number(dayRecord.expectedBalance ?? expectedBalance)) : 0,
      note: dayRecord?.note || '',
      lastUpdatedAt: dayRecord?.createdAt || null,
    }
  })
  return {
    date,
    accounts: rows,
    previousTotal: money(rows.filter((row) => row.active).reduce((sum, row) => sum + row.previousBalance, 0)),
    expectedTotal: money(rows.filter((row) => row.active).reduce((sum, row) => sum + row.expectedBalance, 0)),
    currentTotal: money(rows.filter((row) => row.active).reduce((sum, row) => sum + row.currentBalance, 0)),
  }
}

export function createBankAccount(database, input, actor = null) {
  const name = String(input.name || '').trim()
  if (!name) throw new Error('Enter a bank or wallet name.')
  if ((database.bankAccounts || []).some((entry) => entry.name.toLowerCase() === name.toLowerCase())) throw new Error('A bank account with this name already exists.')
  const account = record('bank-account', { name, openingBalance: money(amountOf(input.openingBalance ?? 0)), active: true, createdById: String(actor?._id || ''), createdByName: actor?.name || '' })
  const next = { ...database, bankAccounts: [account, ...(database.bankAccounts || [])], auditHistory: addAudit(database, 'bank-account-created', account.id, `Bank account ${name} created`) }
  return { database: next, record: account }
}

export function updateBankAccount(database, input, actor = null) {
  const account = (database.bankAccounts || []).find((entry) => entry.id === input.accountId)
  if (!account) throw new Error('Bank account could not be found.')
  const name = input.name == null ? account.name : String(input.name).trim()
  if (!name) throw new Error('Enter a bank or wallet name.')
  if ((database.bankAccounts || []).some((entry) => entry.id !== account.id && entry.name.toLowerCase() === name.toLowerCase())) throw new Error('A bank account with this name already exists.')
  const updated = { ...account, name, active: input.active == null ? account.active !== false : Boolean(input.active), updatedAt: now(), updatedById: String(actor?._id || ''), updatedByName: actor?.name || '' }
  const next = { ...database, bankAccounts: database.bankAccounts.map((entry) => entry.id === account.id ? updated : entry), auditHistory: addAudit(database, 'bank-account-updated', account.id, `Bank account ${name} updated`) }
  return { database: next, record: updated }
}

export function recordBankTransaction(database, input, actor = null) {
  const type = input.type
  if (!['withdrawal', 'deposit', 'transfer'].includes(type)) throw new Error('Bank transaction must be a withdrawal, deposit, or transfer.')
  const amount = money(amountOf(input.amount))
  if (amount <= 0) throw new Error('Enter an amount greater than zero.')
  const transactionDate = dateOf(input.date)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transactionDate) || Number.isNaN(Date.parse(`${transactionDate}T00:00:00Z`))) throw new Error('Enter a valid transaction date.')
  const account = (database.bankAccounts || []).find((entry) => entry.id === input.accountId && entry.active !== false)
  if (!account) throw new Error('Select an active bank account.')
  const destinationAccount = input.destinationAccountId
    ? database.bankAccounts.find((entry) => entry.id === input.destinationAccountId && entry.active !== false)
    : null
  if (type === 'transfer' && (!destinationAccount || destinationAccount.id === account.id)) throw new Error('Choose a different active destination bank account.')
  if (type === 'withdrawal' && input.destination === 'account' && (!destinationAccount || destinationAccount.id === account.id)) throw new Error('Choose a different active destination account.')
  const transaction = record('bank-transaction', {
    type,
    accountId: account.id,
    destinationAccountId: destinationAccount?.id || '',
    source: type === 'deposit' ? 'cash' : 'bank',
    destination: type === 'withdrawal' ? (input.destination === 'account' ? 'account' : 'cash') : type === 'transfer' ? 'account' : 'bank',
    amount,
    date: transactionDate,
    reference: String(input.reference || '').trim(),
    note: String(input.note || '').trim(),
    responsibleUserId: String(actor?._id || ''),
    responsibleUserName: actor?.name || '',
  })
  const next = { ...database, bankTransactions: [transaction, ...(database.bankTransactions || [])], auditHistory: addAudit(database, 'bank-transaction', transaction.id, `${type} of Rs. ${amount} from ${account.name} recorded`) }
  return { database: next, record: transaction }
}

export function saveBankBalances(database, input, actor = null) {
  const date = dateOf(input.date)
  if (!Array.isArray(input.balances) || !input.balances.length) throw new Error('Enter at least one bank closing balance.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) throw new Error('Enter a valid bank closing date.')
  const records = [...(database.bankBalanceRecords || [])]
  const createdAt = now()
  for (const entry of input.balances) {
    const account = database.bankAccounts.find((row) => row.id === entry.accountId && row.active !== false)
    if (!account) throw new Error('A selected bank account is missing or inactive.')
    if (entry.closingBalance == null || entry.closingBalance === '' || !Number.isFinite(Number(entry.closingBalance))) throw new Error(`Enter a valid closing balance for ${account.name}.`)
    const closingBalance = money(amountOf(entry.closingBalance))
    const summary = calculateBankBalanceSummary({ ...database, bankBalanceRecords: records }, date)
    const expectedBalance = summary.accounts.find((row) => row.accountId === account.id)?.expectedBalance ?? Number(account.openingBalance || 0)
    const revision = records.filter((row) => row.accountId === account.id && row.date === date).reduce((highest, row) => Math.max(highest, Number(row.revision || 0)), 0) + 1
    records.unshift(record('bank-balance', {
      accountId: account.id,
      accountName: account.name,
      date,
      closingBalance,
      previousBalance: summary.accounts.find((row) => row.accountId === account.id)?.previousBalance || 0,
      expectedBalance,
      difference: money(closingBalance - expectedBalance),
      note: String(entry.note || '').trim(),
      revision,
      createdAt,
      responsibleUserId: actor?.id || '',
      responsibleUserName: actor?.name || '',
    }))
  }
  const next = { ...database, bankBalanceRecords: records, auditHistory: addAudit(database, 'bank-balances-saved', date, `Bank closing balances saved for ${date}`) }
  return { database: next, record: records.filter((entry) => entry.date === date && entry.createdAt === createdAt) }
}

export function financialPeriodDatabase(database, from = '', to = '') {
  const inRange = (value) => { const date = String(value || '').slice(0, 10); return (!from || date >= from) && (!to || date <= to) }
  const byId = new Map(database.sales.map(sale => [sale.id, sale]))
  return { ...database,
    sales: database.sales.filter(sale => inRange(sale.date)).map(sale => ({ ...sale, total: Number(sale.total ?? sale.totalAmount ?? 0) + Number(sale.returnTotal || 0), returnTotal: 0, items: (sale.items || []).filter(item => !item.isReturn) })),
    returns: database.returns.filter(entry => inRange(byId.get(entry.saleId)?.date || entry.saleDate || entry.date)).map(entry => {
      const item = byId.get(entry.saleId)?.items?.find(item => entry.lineId ? item.lineId === entry.lineId : item.productId === entry.productId)
      return { ...entry, refundType: entry.refundType === 'sale-adjustment' ? 'financial-adjustment' : entry.refundType, unitCostAtSale: entry.unitCostAtSale ?? item?.unitCostAtSale ?? item?.costPrice ?? 0 }
    }),
    expenses: database.expenses.filter(entry => inRange(entry.date)),
  }
}

export function calculateBusinessTotals(database) {
  const getGrossBilled = (sale) => Number(sale.subtotal ?? (sale.items || []).filter((item) => !item.isReturn).reduce((sum, item) => sum + Number(item.lineTotal ?? Number(item.quantity || 0) * Number(item.unitPrice ?? item.price ?? 0)), 0))
  const getDiscount = (sale) => Number(sale.discount || 0)
  const getBillReturns = (sale) => Number(sale.returnTotal || 0)
  const getNetBill = (sale) => Number(sale.total ?? sale.totalAmount ?? (getGrossBilled(sale) - getDiscount(sale) - getBillReturns(sale)))
  const grossBilled = database.sales.reduce((sum, sale) => sum + getGrossBilled(sale), 0)
  const discounts = database.sales.reduce((sum, sale) => sum + getDiscount(sale), 0)
  const billReturnAdjustments = database.sales.reduce((sum, sale) => sum + getBillReturns(sale), 0)
  const returnsProcessedSeparately = database.returns.filter((entry) => entry.refundType !== 'sale-adjustment')
  const separateReturnAmount = returnsProcessedSeparately.reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  const netSales = database.sales.reduce((sum, sale) => sum + getNetBill(sale), 0) - separateReturnAmount
  const billCost = database.sales.reduce((sum, sale) => sum + (sale.items || []).reduce((subtotal, item) => {
    const direction = item.isReturn && item.returnCondition === 'sellable' ? -1 : 1
    return subtotal + direction * Number(item.quantity || 0) * Number(item.unitCostAtSale || 0)
  }, 0), 0)
  const separateSellableReturnCost = returnsProcessedSeparately.filter((entry) => entry.condition === 'sellable' || entry.condition === 'Sellable stock').reduce((sum, entry) => sum + Number(entry.quantity || 0) * Number(entry.unitCostAtSale || 0), 0)
  const costOfGoods = billCost - separateSellableReturnCost
  const expenses = database.expenses.reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  return {
    grossBilled,
    discounts,
    billReturnAdjustments,
    separateReturnAmount,
    netSales,
    costOfGoods,
    estimatedGrossProfit: netSales - costOfGoods,
    expenses,
    estimatedNetResult: netSales - costOfGoods - expenses,
  }
}

export function calculateAccountLedger(database, accountType, accountId) {
  const isCustomer = accountType === 'customer'
  if (!isCustomer && accountType !== 'supplier') throw new Error('Account type must be customer or supplier.')
  const collection = isCustomer ? 'customers' : 'suppliers'
  const account = database[collection].find((entry) => entry.id === accountId)
  if (!account) throw new Error(`The ${accountType} account could not be found.`)
  const entries = [
    ...(Number(account.openingBalance || 0) ? [{ id: `opening-${account.id}`, date: account.createdAt?.slice(0, 10) || '', title: 'Opening balance', amount: Math.abs(Number(account.openingBalance)), direction: Number(account.openingBalance) < 0 ? 'credit' : 'debit' }] : []),
    ...(isCustomer
      ? database.sales.filter((sale) => sale.customerId === account.id).map((sale) => ({ id: sale.id, date: sale.date, title: `${Number(sale.total) < 0 ? 'Return' : 'Sale'} ${sale.number || ''}`.trim(), amount: Math.abs(Number(sale.total || 0)), direction: Number(sale.total) < 0 ? 'credit' : 'debit' }))
      : database.purchases.filter((purchase) => purchase.supplierId === account.id).map((purchase) => ({ id: purchase.id, date: purchase.date, title: `Stock purchase · ${receivingLabel(purchase)}`, batchNumber: receivingLabel(purchase), amount: Number(purchase.total || 0), direction: 'debit' }))),
    ...database.payments.filter((payment) => payment[isCustomer ? 'customerId' : 'supplierId'] === account.id).map((payment) => ({ id: payment.id, date: payment.date, title: `${payment.method} ${payment.type === 'cheque-reversal' ? 'returned' : 'payment'}`, amount: Number(payment.amount || 0), direction: payment.type === 'cheque-reversal' ? 'debit' : payment.type === 'customer-refund' ? (database.sales.some((sale) => sale.id === payment.referenceId) ? 'debit' : 'memo') : 'credit' })),
    ...(isCustomer ? database.accountAdjustments.filter((entry) => entry.customerId === account.id).map((entry) => ({ id: entry.id, date: entry.date, title: entry.direction === 'debit' ? 'Balance increased' : 'Balance reduced', reason: entry.reason, note: entry.reason, amount: Number(entry.amount || 0), direction: entry.direction })) : []),
    ...(isCustomer
      ? database.returns.filter((entry) => entry.customerId === account.id && entry.refundType !== 'sale-adjustment').map((entry) => ({ id: entry.id, date: entry.date, title: entry.refundType === 'cash' ? `Cash refund · ${entry.itemName}` : `Khata return · ${entry.itemName}`, amount: Number(entry.amount || 0), direction: entry.refundType === 'cash' ? 'memo' : 'credit' }))
      : database.supplierReturns.filter((entry) => entry.supplierId === account.id).map((entry) => ({ id: entry.id, date: entry.date, title: `Return · ${entry.itemName}`, amount: Number(entry.amount || 0), direction: 'credit' }))),
    ...(!isCustomer ? database.claims.filter((claim) => claim.supplierId === account.id && claim.status === 'Approved').map((claim) => ({ id: claim.id, date: claim.date, title: 'Approved defect claim', amount: Number(claim.amount || 0), direction: 'credit' })) : []),
  ].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
  const calculatedBalance = entries.reduce((balance, entry) => balance + (entry.direction === 'debit' ? entry.amount : entry.direction === 'credit' ? -entry.amount : 0), 0)
  return { entries, calculatedBalance, storedBalance: Number(account.balance || 0) }
}

export function validateBackup(data) {
  const currentFormat = data?.version === APP_DB_VERSION
  if (data && data.version == null && Array.isArray(data.customers) && Array.isArray(data.savedBills) && Array.isArray(data.heldBills)) {
    const legacy = createEmptyDatabase()
    legacy.customers = data.customers.map((customer, index) => ({ ...customer, id: String(customer.id || `legacy-customer-${index + 1}`), openingBalance: Number(customer.openingBalance || 0), balance: Number(customer.balance ?? customer.openingBalance ?? 0) }))
    legacy.sales = data.savedBills.map((bill, index) => ({ ...bill, id: String(bill.id || `legacy-sale-${index + 1}`), items: (bill.items || []).map((item, lineIndex) => ({ ...item, lineId: String(item.lineId || item.id || `legacy-line-${index + 1}-${lineIndex + 1}`), price: Number(item.price ?? item.unitPrice ?? 0), unitPrice: Number(item.unitPrice ?? item.price ?? 0) })) }))
    legacy.heldOrders = data.heldBills.map((bill, index) => ({ ...bill, id: String(bill.id || `legacy-held-${index + 1}`), status: 'held', items: (bill.items || []).map((item, lineIndex) => ({ ...item, lineId: String(item.lineId || item.id || `legacy-held-line-${index + 1}-${lineIndex + 1}`) })) }))
    data = legacy
  }
  if (data?.version === 1) {
    data = {
      ...data,
      version: APP_DB_VERSION,
      sales: (data.sales || []).map((sale) => ({ ...sale, items: (sale.items || []).map((item, index) => ({ ...item, lineId: item.lineId || item.id || `migrated-${sale.id}-${index}`, unitPrice: Number(item.unitPrice ?? item.price ?? 0), price: Number(item.price ?? item.unitPrice ?? 0), unitCostAtSale: Number(item.unitCostAtSale || 0) })) })),
      purchases: (data.purchases || []).map((purchase) => ({ ...purchase, items: (purchase.items || []).map((item, index) => ({ ...item, lineId: item.lineId || `migrated-${purchase.id}-${index}` })) })),
    }
  }
  if (!data || typeof data !== 'object' || data.version !== APP_DB_VERSION) throw new Error('Unsupported or invalid application backup.')
  const database = createEmptyDatabase()
  const additiveCollections = new Set(['accountAdjustments', 'bankAccounts', 'bankTransactions', 'bankBalanceRecords'])
  for (const key of Object.keys(database)) {
    if (Array.isArray(database[key])) {
      if (!Array.isArray(data[key]) && !additiveCollections.has(key)) throw new Error(`Backup is missing a valid ${key} collection.`)
      const rows = data[key] || []
      const ids = new Set()
      for (const item of rows) {
        if (!item || typeof item !== 'object' || !item.id || ids.has(item.id)) throw new Error(`The ${key} collection contains an invalid or duplicate ID.`)
        ids.add(item.id)
      }
      database[key] = rows
    } else if (key === 'version') {
      database.version = APP_DB_VERSION
    } else if (data[key] && typeof data[key] === 'object' && !Array.isArray(data[key])) {
      database[key] = data[key]
    }
  }
  if (currentFormat) validateRelationships(database)
  return database
}

function validateRelationships(database) {
  const assertReference = (collection, id, description) => {
    if (id && !database[collection].some((entry) => entry.id === id)) throw new Error(`Backup contains a ${description} linked to a missing record.`)
  }
  for (const sale of database.sales) {
    assertReference('customers', sale.customerId, 'sale/customer relationship')
    for (const item of sale.items || []) assertReference('products', item.productId, 'sale item/product relationship')
  }
  for (const purchase of database.purchases) {
    assertReference('suppliers', purchase.supplierId, 'purchase/supplier relationship')
    for (const item of purchase.items || []) {
      assertReference('products', item.productId, 'purchase item/product relationship')
      if (purchase.batchNumber && item.batchNumber !== purchase.batchNumber) throw new Error('Receiving items must belong to their bill Batch Number.')
    }
  }
  for (const product of database.products) {
    if (!product.purchaseId) continue
    assertReference('purchases', product.purchaseId, 'stock/receiving relationship')
    const purchase = database.purchases.find((entry) => entry.id === product.purchaseId)
    if (purchase.batchNumber && product.batchNumber !== purchase.batchNumber) throw new Error('Received stock must retain its bill Batch Number.')
  }
  for (const entry of database.returns) {
    assertReference('sales', entry.saleId, 'customer return/sale relationship')
    assertReference('sales', entry.adjustmentSaleId, 'customer return/adjustment relationship')
    assertReference('products', entry.productId, 'customer return/product relationship')
  }
  for (const entry of database.supplierReturns) {
    assertReference('purchases', entry.purchaseId, 'supplier return/purchase relationship')
    assertReference('suppliers', entry.supplierId, 'supplier return/supplier relationship')
    assertReference('products', entry.productId, 'supplier return/product relationship')
  }
  for (const entry of database.accountAdjustments) assertReference('customers', entry.customerId, 'balance entry/customer relationship')
  for (const entry of database.payments) {
    assertReference('customers', entry.customerId, 'payment/customer relationship')
    assertReference('suppliers', entry.supplierId, 'payment/supplier relationship')
  }
  for (const entry of database.cheques) {
    assertReference(entry.partyType === 'supplier' ? 'suppliers' : 'customers', entry.partyId, 'cheque/account relationship')
  }
  for (const entry of database.stockMovements) assertReference('products', entry.productId, 'stock movement/product relationship')
  for (const entry of database.heldOrders) {
    for (const item of entry.items || []) assertReference('products', item.productId, 'held item/product relationship')
  }
  for (const entry of database.claims) {
    assertReference('products', entry.productId, 'claim/product relationship')
    assertReference('suppliers', entry.supplierId, 'claim/supplier relationship')
  }
  for (const transaction of database.bankTransactions) {
    assertReference('bankAccounts', transaction.accountId, 'bank transaction/account relationship')
    assertReference('bankAccounts', transaction.destinationAccountId, 'bank transfer destination/account relationship')
  }
  for (const balance of database.bankBalanceRecords) assertReference('bankAccounts', balance.accountId, 'bank balance/account relationship')
}

export function createManualCheque(database, input, actor = null) {
  const amount = amountOf(input.amount)
  if (!amount) throw new Error('Cheque amount must be greater than zero.')
  const direction = input.direction === 'given' ? 'given' : 'received'
  const partyType = input.partyType || (direction === 'given' ? 'supplier' : 'customer')
  const collection = partyType === 'supplier' ? 'suppliers' : 'customers'
  const party = database[collection].find((entry) => entry.id === input.partyId)
  if (!party) throw new Error(`The ${partyType} account could not be found.`)
  const cheque = record('cheque', {
    direction,
    partyType,
    partyId: party.id,
    party: party.name,
    amount,
    number: String(input.number || '').trim(),
    bank: String(input.bank || '').trim(),
    issued: dateOf(input.issued || input.date),
    dueDate: input.dueDate || input.expectedClearanceDate || '',
    expectedClearanceDate: input.expectedClearanceDate || '',
    notes: String(input.notes || '').trim(),
    sourceType: input.sourceType || 'manual',
    referenceId: input.referenceId || '',
    status: 'Pending',
    createdById: String(actor?._id || ''),
    createdByName: actor?.name || '',
  })
  const next = { ...database, cheques: [cheque, ...database.cheques], auditHistory: addAudit(database, 'cheque', cheque.id, `Manual ${direction} cheque recorded`) }
  return { database: next, record: cheque }
}

// Several cheques from one cheque book given to a supplier at once, each with its own number,
// date and amount. The supplier's balance falls as soon as they are handed over; a cheque that
// bounces or is cancelled later puts its amount back.
export function createChequeSeries(database, input, actor = null) {
  const idempotencyKey = String(input.idempotencyKey || '')
  const saved = idempotencyKey && database.cheques.filter((entry) => entry.seriesKey === idempotencyKey)
  if (saved?.length) return { database, record: seriesRecord(saved) }
  const supplier = database.suppliers.find((entry) => entry.id === input.partyId)
  if (!supplier) throw new Error('The supplier account could not be found.')
  const rows = Array.isArray(input.cheques) ? input.cheques : []
  if (!rows.length || rows.length > 100) throw new Error('Enter between 1 and 100 cheques.')
  const bank = String(input.bank || '').trim()
  if (!bank) throw new Error('Enter the bank of the cheques.')
  const issued = dateOf(input.issued)
  const seriesId = makeId('cheque-series')
  const keyOf = (number, name) => `${String(number).trim().toLowerCase()}|${String(name || '').trim().toLowerCase()}`
  const used = new Set(database.cheques.filter((entry) => entry.direction === 'given' && entry.number && entry.status !== 'Cancelled').map((entry) => keyOf(entry.number, entry.bank)))
  const payments = []
  const cheques = rows.map((row) => {
    const number = String(row.number || '').trim()
    if (!number) throw new Error('Every cheque needs a number.')
    if (used.has(keyOf(number, bank))) throw new Error(`Cheque ${number} of ${bank} is already recorded.`)
    used.add(keyOf(number, bank))
    const amount = money(amountOf(row.amount))
    if (!(amount > 0)) throw new Error('Cheque amount must be greater than zero.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(row.date || '')) || Number.isNaN(Date.parse(`${row.date}T00:00:00Z`))) throw new Error('Choose a cash date for every cheque.')
    const cheque = record('cheque', { direction: 'given', partyType: 'supplier', partyId: supplier.id, party: supplier.name, amount, number, bank, issued, dueDate: row.date, expectedClearanceDate: row.date, notes: '', sourceType: 'series', seriesId, ...(idempotencyKey ? { seriesKey: idempotencyKey } : {}), appliedToBalance: true, status: 'Pending', createdById: String(actor?._id || ''), createdByName: actor?.name || '' })
    cheque.referenceId = cheque.id
    payments.push(record('payment', { type: 'supplier-payment', accountType: 'supplier', method: 'cheque', amount, supplierId: supplier.id, referenceId: cheque.id, date: issued, note: `Cheque ${number} · ${bank}` }))
    return cheque
  })
  const series = seriesRecord(cheques)
  const next = {
    ...database,
    suppliers: updateBalance(database.suppliers, supplier.id, -series.amount),
    payments: [...payments, ...database.payments],
    cheques: [...cheques, ...database.cheques],
    auditHistory: addAudit(database, 'cheque-series', seriesId, `${cheques.length} cheques worth Rs. ${series.amount} given to ${supplier.name}`),
  }
  return { database: next, record: series }
}

const seriesRecord = (cheques) => ({ id: cheques[0].seriesId, party: cheques[0].party, count: cheques.length, firstNumber: cheques[0].number, lastNumber: cheques.at(-1).number, amount: money(cheques.reduce((sum, entry) => sum + Number(entry.amount), 0)) })

// Taking back a cheque from a series removes its payment, so the supplier is owed that money again.
export function deleteChequeSeries(database, input, actor = null) {
  const cheques = database.cheques.filter((entry) => entry.seriesId && entry.seriesId === input.seriesId)
  if (!cheques.length) throw new Error('The cheques could not be found.')
  if (cheques.some((entry) => entry.status !== 'Pending' || Number(entry.paidOutsideChequeAmount || 0) > 0)) throw new Error('Some of these cheques are no longer pending. Delete the pending ones one by one.')
  const next = cheques.reduce((current, entry) => deleteCheque(current, { chequeId: entry.id }, actor).database, database)
  return { database: next, record: seriesRecord(cheques) }
}

export function updateClaimDetails(database, input) {
  const claim = database.claims.find((entry) => entry.id === input.claimId)
  if (!claim) throw new Error('Claim could not be found.')
  const updated = {
    ...claim,
    dispatchDate: input.dispatchDate ?? claim.dispatchDate ?? '',
    dispatchReference: input.dispatchReference ?? claim.dispatchReference ?? '',
    expectedCreditDate: input.expectedCreditDate ?? claim.expectedCreditDate ?? '',
    physicalStatus: input.physicalStatus ?? claim.physicalStatus ?? 'quarantine',
    financialStatus: input.financialStatus ?? claim.financialStatus ?? 'pending',
    note: input.note ?? claim.note ?? '',
    updatedAt: now(),
  }
  const next = { ...database, claims: database.claims.map((entry) => entry.id === claim.id ? updated : entry), auditHistory: addAudit(database, 'claim-update', claim.id, 'Claim dispatch or credit details updated') }
  return { database: next, record: updated }
}

export function completeHeldOrder(database, input) {
  const released = releaseHeldOrder(database, input.heldId, 'completed')
  const held = released.record
  return createSale(released.database, {
    ...input,
    customerId: input.customerId || held.customerId,
    customer: input.customer || held.customer || '',
    items: input.items || held.items.map((item) => ({ ...item, quantity: Number(item.remainingQuantity ?? item.quantity) })),
    payments: input.payments || held.payments || {},
    discount: input.discount ?? held.discount ?? 0,
    cheque: input.cheque || held.cheque,
    paymentDue: input.paymentDue || held.paymentDue || '',
    number: input.number,
    customerPhone: input.customerPhone || held.customerPhone || '',
    customerAddress: input.customerAddress || held.customerAddress || '',
    padInvoiceNumber: input.padInvoiceNumber || held.padInvoiceNumber || '',
  })
}

export function partialDeliverHeldOrder(database, input) {
  const held = database.heldOrders.find((entry) => entry.id === input.heldId)
  if (!held) throw new Error('Held order could not be found.')
  if (!Array.isArray(input.items) || input.items.length === 0) throw new Error('Choose at least one remaining quantity to deliver.')
  const deliveredItems = input.items.map((item) => {
    const original = held.items.find((entry) => (item.lineId && entry.lineId === item.lineId) || (item.productId && entry.productId === item.productId) || (item.code && entry.code === item.code))
    if (!original || original.isReturn) throw new Error('A delivery line does not match the held order.')
    const remaining = Number(original.remainingQuantity ?? original.quantity)
    const quantity = positiveQuantity(item.quantity)
    if (quantity > remaining) throw new Error(`Delivery quantity exceeds remaining quantity for ${original.name}.`)
    return { ...original, quantity, price: item.price ?? original.price ?? original.unitPrice }
  })
  const releasedQuantities = deliveredItems.reduce((map, item) => {
    map[item.productId] = (map[item.productId] || 0) + item.quantity
    return map
  }, {})
  const products = held.kind === 'quotation' ? database.products : database.products.map((product) => {
    const quantity = releasedQuantities[product.id] || 0
    return quantity ? { ...product, reservedQuantity: Math.max(0, Number(product.reservedQuantity || 0) - quantity) } : product
  })
  const remainingItems = held.items.map((item) => {
    const delivered = deliveredItems.find((entry) => (item.lineId && entry.lineId === item.lineId) || (item.productId && entry.productId === item.productId))
    if (!delivered) return item
    return { ...item, remainingQuantity: Number(item.remainingQuantity ?? item.quantity) - delivered.quantity }
  }).filter((item) => Number(item.remainingQuantity ?? item.quantity) > 0)
  const working = { ...database, products, heldOrders: remainingItems.length
    ? database.heldOrders.map((entry) => entry.id === held.id ? { ...entry, items: remainingItems, status: 'partial' } : entry)
    : database.heldOrders.filter((entry) => entry.id !== held.id) }
  const saleResult = createSale(working, {
    ...input,
    customerId: input.customerId || held.customerId,
    customer: input.customer || held.customer || '',
    items: deliveredItems,
    payments: input.payments || {},
    discount: input.discount ?? 0,
    cheque: input.cheque,
    paymentDue: input.paymentDue || '',
    number: input.number,
    customerPhone: input.customerPhone || held.customerPhone || '',
    customerAddress: input.customerAddress || held.customerAddress || '',
    padInvoiceNumber: input.padInvoiceNumber || held.padInvoiceNumber || '',
  })
  saleResult.database = { ...saleResult.database, auditHistory: addAudit(saleResult.database, 'held-order-partial', held.id, `Partial delivery from held order ${held.id}`) }
  return { database: saleResult.database, record: { sale: saleResult.record, heldOrder: remainingItems.length ? saleResult.database.heldOrders.find((entry) => entry.id === held.id) : null } }
}

export function recordFinanceEntry(database, input) {
  const amount = amountOf(input.amount)
  if (!amount) throw new Error('Finance amount must be greater than zero.')
  const type = String(input.type || 'expense')
  if (!['expense', 'drawing', 'family-drawing', 'capital', 'transfer'].includes(type)) throw new Error('Finance type must be expense, drawing, family-drawing, capital, or transfer.')
  if (type === 'expense' || type === 'drawing' || type === 'family-drawing') {
    const category = type === 'expense' ? (input.category || 'Other') : type === 'family-drawing' ? 'Family drawing' : 'Personal withdrawal'
    return recordExpense(database, { ...input, category, amount, method: input.method || 'cash' })
  }
  const entry = record('finance', {
    type,
    amount,
    date: dateOf(input.date),
    method: input.method || 'bank',
    fromAccount: input.fromAccount || '',
    toAccount: input.toAccount || '',
    description: input.description || '',
  })
  const next = { ...database, financeEntries: [entry, ...(database.financeEntries || [])], auditHistory: addAudit(database, 'finance', entry.id, `${type} recorded`) }
  return { database: next, record: entry }
}

export function bulkAccountRecovery(database, input) {
  if (!Array.isArray(input.items) || input.items.length === 0) throw new Error('Add at least one recovery line.')
  const method = input.method || 'cash'
  if (!['cash', 'bank'].includes(method)) throw new Error('Bulk recovery must be cash or bank.')
  const seen = new Set()
  for (const item of input.items) {
    const accountId = item.accountId || item.customerId
    const account = database.customers.find((customer) => customer.id === accountId)
    if (!account) throw new Error('A recovery customer account could not be found.')
    if (seen.has(accountId)) throw new Error(`Duplicate recovery for ${account.name}.`)
    seen.add(accountId)
    const amount = amountOf(item.amount)
    if (amount <= 0) throw new Error(`Recovery for ${account.name} must be greater than zero.`)
    if (amount > Number(account.balance || 0) + 0.005) throw new Error(`Recovery for ${account.name} exceeds the outstanding balance.`)
  }
  let working = database
  const records = []
  for (const item of input.items) {
    const result = recordAccountPayment(working, {
      accountType: 'customer',
      accountId: item.accountId || item.customerId,
      amount: item.amount,
      method,
      date: input.date,
      note: item.note || 'Bulk recovery',
    })
    working = result.database
    records.push(result.record)
  }
  working = { ...working, auditHistory: addAudit(working, 'bulk-recovery', records[0]?.id, `Bulk ${method} recovery of ${records.length} accounts`) }
  return { database: working, record: records }
}

export function createInstallmentPlan(database, input) {
  if (!input.customerId) throw new Error('Choose a customer for the installment plan.')
  const customer = database.customers.find((entry) => entry.id === input.customerId)
  if (!customer) throw new Error('The customer account could not be found.')
  const totalAmount = amountOf(input.totalAmount)
  const installmentCount = positiveQuantity(input.installmentCount)
  const amountEach = Math.round((totalAmount / installmentCount) * 100) / 100
  const startDate = dateOf(input.startDate || input.date)
  const schedule = Array.from({ length: installmentCount }, (_, index) => {
    const due = new Date(`${startDate}T00:00:00`)
    due.setMonth(due.getMonth() + index)
    return { installmentNumber: index + 1, dueDate: localDateString(due), amount: index === installmentCount - 1 ? Math.round((totalAmount - amountEach * (installmentCount - 1)) * 100) / 100 : amountEach, paid: 0, status: 'pending' }
  })
  const plan = record('installment', {
    customerId: customer.id,
    customer: customer.name,
    saleId: input.saleId || '',
    totalAmount,
    installmentCount,
    paidAmount: 0,
    schedule,
    status: 'active',
    date: startDate,
  })
  const next = { ...database, installments: [plan, ...(database.installments || [])], auditHistory: addAudit(database, 'installment', plan.id, `Installment plan created for ${customer.name}`) }
  return { database: next, record: plan }
}

export function receiveInstallmentPayment(database, input) {
  const plan = (database.installments || []).find((entry) => entry.id === input.installmentId)
  if (!plan) throw new Error('Installment plan could not be found.')
  const amount = amountOf(input.amount)
  if (!amount) throw new Error('Installment amount must be greater than zero.')
  let remaining = amount
  const schedule = plan.schedule.map((row) => {
    if (!remaining || row.status === 'paid') return row
    const due = Math.max(0, Number(row.amount) - Number(row.paid || 0))
    const applied = Math.min(due, remaining)
    remaining -= applied
    const paid = Number(row.paid || 0) + applied
    return { ...row, paid, status: paid + 0.005 >= Number(row.amount) ? 'paid' : 'partial' }
  })
  const paidAmount = Number(plan.paidAmount || 0) + amount
  const updated = { ...plan, schedule, paidAmount, status: paidAmount + 0.005 >= Number(plan.totalAmount) ? 'completed' : 'active' }
  const paymentResult = recordAccountPayment(database, {
    accountType: 'customer',
    accountId: plan.customerId,
    amount,
    method: input.method || 'cash',
    date: input.date,
    note: `Installment ${plan.id}`,
    referenceId: plan.id,
  })
  const next = { ...paymentResult.database, installments: (paymentResult.database.installments || []).map((entry) => entry.id === plan.id ? updated : entry) }
  return { database: next, record: updated }
}

export function updateProductDetails(database, input) {
  const product = database.products.find((entry) => entry.id === input.productId)
  if (!product) throw new Error('Product could not be found.')
  const stockQuantity = input.stockQuantity == null || input.stockQuantity === '' ? Number(product.stockQuantity || 0) : nonnegativeWholeQuantity(input.stockQuantity)
  const change = stockQuantity - Number(product.stockQuantity || 0)
  if (change && input.expectedStockQuantity != null && Number(input.expectedStockQuantity) !== Number(product.stockQuantity || 0)) throw new Error('This stock changed on another screen. Close it and open it again.')
  if (stockQuantity < Number(product.reservedQuantity || 0)) throw new Error('Stock cannot be reduced below the amount reserved for held orders.')
  const tan = input.productType == null ? product.productType === 'tan' : input.productType === 'tan'
  if (tan && input.productType != null && !(Number(input.metersPerTan) > 0)) throw new Error('Enter valid meters per Tan.')
  const updated = {
    ...product,
    name: input.name == null ? product.name : String(input.name).trim(),
    code: input.code == null ? product.code : String(input.code).trim(),
    article: input.article == null ? product.article : String(input.article).trim(),
    rackLocation: input.rackLocation == null ? product.rackLocation : String(input.rackLocation).trim(),
    salePrice: input.salePrice == null ? product.salePrice : amountOf(input.salePrice),
    averageCost: input.averageCost == null ? product.averageCost : amountOf(input.averageCost),
    labels: input.labels == null ? product.labels || [] : input.labels,
    active: input.active == null ? product.active : Boolean(input.active),
    stockQuantity,
    season: input.season == null ? product.season : String(input.season).trim(),
    brandName: input.brandName == null ? product.brandName : String(input.brandName).trim(),
    ...(input.productType == null ? {} : tan
      ? { productType: 'tan', tanType: String(input.tanType || '').trim(), metersPerTan: Number(input.metersPerTan), buyPricePerMeter: amountOf(input.buyPricePerMeter ?? 0), salePricePerMeter: amountOf(input.salePricePerMeter ?? 0) }
      : { productType: 'suit', tanType: '', metersPerTan: undefined, buyPricePerMeter: undefined, salePricePerMeter: undefined }),
    size: input.size == null ? product.size : String(input.size).trim(),
    color: input.color == null ? product.color : String(input.color).trim(),
  }
  const stockMovements = change ? addMovement(database, { productId: product.id, type: 'adjustment', quantity: change, referenceId: product.id, date: dateOf(), note: 'Stock details edited' }) : database.stockMovements
  const next = { ...database, stockMovements, products: database.products.map((entry) => entry.id === product.id ? updated : entry), auditHistory: addAudit(database, 'product-update', product.id, `Product ${updated.name} updated`) }
  return { database: next, record: updated }
}

export function updateAccountDetails(database, input) {
  const key = input.accountType === 'supplier' ? 'suppliers' : 'customers'
  const account = database[key].find((entry) => entry.id === input.accountId)
  if (!account) throw new Error(`The ${input.accountType || 'customer'} account could not be found.`)
  const supplierCode = input.accountType === 'supplier' && input.supplierCode != null ? String(input.supplierCode).trim().toUpperCase() : account.supplierCode
  if (input.accountType === 'supplier' && supplierCode && database.suppliers.some((entry) => entry.id !== account.id && String(entry.supplierCode || '').trim().toUpperCase() === supplierCode)) throw new Error('A supplier with this code already exists.')
  const updated = {
    ...account,
    name: input.name == null ? account.name : String(input.name).trim(),
    ...(input.accountType === 'supplier' ? { supplierCode } : {}),
    phone: input.phone == null ? account.phone : String(input.phone).trim(),
    address: input.address == null ? account.address : String(input.address).trim(),
    city: input.city == null ? account.city : String(input.city).trim(),
    notes: input.notes == null ? account.notes : String(input.notes).trim(),
    active: input.active == null ? account.active : Boolean(input.active),
  }
  const next = { ...database, [key]: database[key].map((entry) => entry.id === account.id ? updated : entry), auditHistory: addAudit(database, `${input.accountType || 'customer'}-update`, account.id, `${updated.name} details updated`) }
  return { database: next, record: updated }
}

export function updateSaleReceiptDetails(database, input) {
  const sale = database.sales.find((entry) => entry.id === input.saleId)
  if (!sale) throw new Error('Sale could not be found.')
  const paymentDue = input.paymentDue == null ? sale.paymentDue || '' : String(input.paymentDue).trim()
  if (paymentDue && !/^\d{4}-\d{2}-\d{2}$/.test(paymentDue)) throw new Error('Enter a valid payment due date.')
  const updated = {
    ...sale,
    padInvoiceNumber: input.padInvoiceNumber == null ? sale.padInvoiceNumber : String(input.padInvoiceNumber).trim(),
    customerPhone: input.customerPhone == null ? sale.customerPhone : String(input.customerPhone).trim(),
    customerAddress: input.customerAddress == null ? sale.customerAddress : String(input.customerAddress).trim(),
    paymentDue,
  }
  return { database: { ...database, sales: database.sales.map((entry) => entry.id === sale.id ? updated : entry), auditHistory: addAudit(database, 'sale-receipt-update', sale.id, `Receipt details updated for ${sale.number}`) }, record: updated }
}

export function updateSaleBill(originalDatabase, input) {
  let database = originalDatabase
  const sale = database.sales.find((entry) => entry.id === input.saleId)
  if (!sale) throw new Error('Sale could not be found.')
  if ((sale.items || []).some((item) => item.isReturn || item.originalSaleId) || database.returns.some((entry) => entry.saleId === sale.id || entry.adjustmentSaleId === sale.id)) {
    throw new Error('A bill linked to returns cannot be edited. Process a separate correction instead.')
  }
  if (!sale.payments || !['paid', 'credit'].includes(sale.status)) throw new Error('This bill has incomplete payment history and cannot be edited safely.')
  const today = businessDateString()
  const saleDate = input.date ? billDate(input.date, sale.date > today ? sale.date : today) : sale.date
  const originalItems = sale.items || []
  if (!originalItems.length) throw new Error('This bill has no saved items to reconcile safely.')
  if (!Array.isArray(input.items) || input.items.length === 0) throw new Error('A bill must keep at least one item. Add an item before saving.')
  const movements = database.stockMovements.filter((entry) => entry.type === 'sale' && entry.referenceId === sale.id)
  if (movements.length !== originalItems.length) throw new Error('This bill has incomplete stock movement history and cannot be edited safely.')
  if (movements.some((movement, index) => movement.productId !== originalItems[index].productId)) throw new Error('This bill has mismatched stock movement history and cannot be edited safely.')
  const itemByLine = new Map(originalItems.map((item) => [item.lineId, item]))
  if (itemByLine.size !== originalItems.length) throw new Error('This bill has duplicate item line history and cannot be edited safely.')
  const retainedLineIds = new Set()
  const items = input.items.map((submitted) => {
    const lineId = String(submitted.lineId || '').trim()
    const quantity = positiveQuantity(submitted.quantity)
    const price = amountOf(submitted.price)
    if (lineId) {
      const original = itemByLine.get(lineId)
      if (!original || retainedLineIds.has(lineId)) throw new Error('Bill items must use unique saved item lines.')
      retainedLineIds.add(lineId)
      return { ...original, quantity, price, unitPrice: price, lineTotal: quantity * price * (original.productType === 'tan' ? Number(original.metersPerTan || 0) : 1) }
    }
    if (isBulkSuit(submitted)) return { lineId: makeId('line'), bulkItem: true, productId: null, code: '', name: submitted.name || 'Suits', quantity, price, unitPrice: price, unitCostAtSale: 0, productType: 'suit', tanType: '', batchNumber: '', metersPerTan: undefined, lineTotal: money(quantity * price) }
    const product = getProduct(database.products, { productId: submitted.productId })
    return {
      lineId: makeId('line'),
      productId: product.id,
      code: product.code ?? '',
      name: product.name,
      quantity,
      price,
      unitPrice: price,
      unitCostAtSale: Number(product.averageCost || 0),
      productType: product.productType === 'tan' ? 'tan' : 'suit', tanType: product.tanType || '', batchNumber: product.batchNumber || '', metersPerTan: product.productType === 'tan' ? Number(product.metersPerTan) : undefined,
      lineTotal: quantity * price * (product.productType === 'tan' ? Number(product.metersPerTan || 0) : 1),
    }
  })
  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0)
  const discount = amountOf(input.discount ?? sale.discount ?? 0)
  if (discount > subtotal) throw new Error('Discount cannot exceed the subtotal.')
  const total = subtotal - discount
  const paymentInput = input.payments ?? sale.payments
  const cash = amountOf(paymentInput?.cash ?? 0)
  const bank = amountOf(paymentInput?.bankTransfer ?? paymentInput?.bank ?? 0)
  const cheque = amountOf(paymentInput?.cheque ?? 0)
  if (cash + bank + cheque > total + 0.005) throw new Error('The edited total cannot be less than payments already recorded.')
  const linkedCheques = database.cheques.filter((entry) => entry.sourceType === 'sale' && entry.referenceId === sale.id)
  const activeCheques = linkedCheques.filter((entry) => entry.status !== 'Cancelled')
  if (input.payments && activeCheques.length > 1 && Math.abs(activeCheques.reduce((sum, entry) => sum + Number(entry.amount || 0), 0) - cheque) > 0.005) throw new Error('This bill has multiple linked cheques; update those through the cheque register.')
  const activeCheque = activeCheques[0]
  const keepCheques = activeCheques.length > 1
  const chequeInput = input.cheque || paymentInput?.chequeDetails || {}
  const chequeInfoChanged = activeCheque && !keepCheques && cheque > 0 && (
    Number(activeCheque.amount || 0) !== cheque
    || String(activeCheque.number || '') !== String(chequeInput.chequeNumber ?? chequeInput.number ?? activeCheque.number ?? '')
    || String(activeCheque.bank || '') !== String(chequeInput.bankName ?? chequeInput.bank ?? activeCheque.bank ?? '')
    || String(activeCheque.issued || '') !== String(chequeInput.chequeDate ?? chequeInput.issued ?? activeCheque.issued ?? '')
    || String(activeCheque.expectedClearanceDate || '') !== String(chequeInput.dueDate ?? chequeInput.expectedClearanceDate ?? activeCheque.expectedClearanceDate ?? '')
  )
  const chequeIsSettled = activeCheque && !['Pending', 'Deposited / Presented', 'Under Clearing', 'Rescheduled'].includes(activeCheque.status)
  if (input.payments && chequeIsSettled && (chequeInfoChanged || cash !== amountOf(sale.payments?.cash) || bank !== amountOf(sale.payments?.bank ?? sale.payments?.bankTransfer) || cheque !== amountOf(sale.payments?.cheque))) {
    throw new Error('This bill has a cleared or resolved cheque; its payment split cannot be changed safely.')
  }
  if (chequeInfoChanged && activeCheque && activeCheque.status !== 'Pending') throw new Error('Only a pending cheque can be changed while editing a bill.')
  const due = Math.max(0, total - cash - bank)
  const wantsCustomer = (input.customerId && input.customerId !== 'walk-in' && input.customerId !== sale.customerId) || !sale.customerId
  const resolved = wantsCustomer ? resolveSaleCustomer(database, { ...input, customer: input.customer ?? sale.customer, customerPhone: input.customerPhone ?? sale.customerPhone, customerAddress: input.customerAddress ?? sale.customerAddress }) : null
  if (resolved) database = resolved.database
  const customer = resolved?.customer || null
  const customerId = customer?.id || sale.customerId || null
  if (due > 0 && !customerId) throw new Error('A bill with unpaid balance needs a customer.')
  if (customer && sale.customerId && activeCheques.some((entry) => entry.status !== 'Pending')) throw new Error('This bill has a cheque in progress; its customer cannot be changed.')
  const oldByProduct = new Map()
  const newByProduct = new Map()
  for (const item of originalItems) oldByProduct.set(item.productId, (oldByProduct.get(item.productId) || 0) + Number(item.quantity || 0))
  for (const item of items) newByProduct.set(item.productId, (newByProduct.get(item.productId) || 0) + item.quantity)
  for (const [productId, quantity] of newByProduct) {
    if (!productId) continue
    const product = database.products.find((entry) => entry.id === productId)
    if (!product) throw new Error('A bill product could not be found.')
    if (Number(product.stockQuantity || 0) + (oldByProduct.get(productId) || 0) - Number(product.reservedQuantity || 0) < quantity) throw new Error(`Not enough available stock for ${product.name}.`)
  }
  const products = database.products.map((product) => ({ ...product, stockQuantity: Number(product.stockQuantity || 0) + (oldByProduct.get(product.id) || 0) - (newByProduct.get(product.id) || 0) }))
  const updated = {
    ...sale,
    date: saleDate,
    ...(customer ? { customerId, customer: customer.name, customerDetails: null } : {}),
    items,
    subtotal,
    discount,
    total,
    due,
    paid: cash + bank,
    payments: {
      ...sale.payments,
      cash,
      bank,
      cheque,
      chequeDetails: cheque > 0 ? {
        ...(sale.payments?.chequeDetails || {}),
        chequeNumber: String(chequeInput.chequeNumber ?? chequeInput.number ?? activeCheque?.number ?? '').trim(),
        bankName: String(chequeInput.bankName ?? chequeInput.bank ?? activeCheque?.bank ?? '').trim(),
        chequeDate: String(chequeInput.chequeDate ?? chequeInput.issued ?? activeCheque?.issued ?? sale.date ?? '').slice(0, 10),
        dueDate: String(chequeInput.dueDate ?? chequeInput.expectedClearanceDate ?? activeCheque?.expectedClearanceDate ?? '').slice(0, 10),
        amount: cheque,
        status: activeCheque?.status || 'Pending',
      } : null,
    },
    cheque: cheque > 0 ? {
      ...(sale.cheque || {}),
      ...chequeInput,
      chequeNumber: String(chequeInput.chequeNumber ?? chequeInput.number ?? activeCheque?.number ?? '').trim(),
      bankName: String(chequeInput.bankName ?? chequeInput.bank ?? activeCheque?.bank ?? '').trim(),
      chequeDate: String(chequeInput.chequeDate ?? chequeInput.issued ?? activeCheque?.issued ?? sale.date ?? '').slice(0, 10),
      dueDate: String(chequeInput.dueDate ?? chequeInput.expectedClearanceDate ?? activeCheque?.expectedClearanceDate ?? '').slice(0, 10),
      amount: cheque,
      status: activeCheque?.status || 'Pending',
    } : null,
    bankDetails: bank > 0 ? {
      bankName: String(input.bankDetails?.bankName ?? sale.bankDetails?.bankName ?? '').trim(),
      accountNumber: String(input.bankDetails?.accountNumber ?? sale.bankDetails?.accountNumber ?? '').trim(),
      amount: bank,
    } : null,
    status: due > 0 ? 'credit' : 'paid',
    padInvoiceNumber: input.padInvoiceNumber == null ? sale.padInvoiceNumber || '' : String(input.padInvoiceNumber).trim(),
    customerPhone: input.customerPhone == null ? sale.customerPhone || '' : String(input.customerPhone).trim(),
    customerAddress: input.customerAddress == null ? sale.customerAddress || '' : String(input.customerAddress).trim(),
  }
  const movementByLine = new Map(originalItems.map((item, index) => [item.lineId, movements[index]]))
  const retainedMovements = database.stockMovements.filter((movement) => movement.type !== 'sale' || movement.referenceId !== sale.id)
  const updatedMovements = items.map((item) => {
    const originalMovement = movementByLine.get(item.lineId)
    if (originalMovement) return { ...originalMovement, productId: item.productId, quantity: -item.quantity, date: saleDate }
    return record('move', { productId: item.productId, type: 'sale', quantity: -item.quantity, referenceId: sale.id, date: sale.date, note: sale.number || 'Sale' })
  })
  const customers = updateBalance(updateBalance(database.customers, sale.customerId, -Number(sale.due || 0)), customerId, due)
  let payments = database.payments.map((entry) => entry.type === 'customer-payment' && entry.referenceId === sale.id && entry.method !== 'cheque-cleared' ? { ...entry, customerId, date: saleDate } : entry)
  if (input.payments) {
    for (const [method, amount] of [['cash', cash], ['bank', bank]]) {
      const linked = payments.filter((entry) => entry.type === 'customer-payment' && entry.referenceId === sale.id && entry.method === method)
      const keepId = linked[0]?.id
      payments = payments.map((entry) => entry.type === 'customer-payment' && entry.referenceId === sale.id && entry.method === method
        ? { ...entry, amount: entry.id === keepId ? amount : 0, ...(method === 'bank' ? { bankDetails: updated.bankDetails } : {}) }
        : entry)
      if (!linked.length && amount > 0) payments = addPayment({ ...database, payments }, { type: 'customer-payment', method, amount, ...(method === 'bank' ? { bankDetails: updated.bankDetails } : {}), customerId, referenceId: sale.id, date: saleDate })
    }
  }
  let cheques = customer ? database.cheques.map((entry) => activeCheques.includes(entry) ? { ...entry, partyId: customerId, party: customer.name } : entry) : database.cheques
  if (keepCheques) {
    // Several cheques on one bill stay as they are; the cheque register changes them.
  } else if (input.payments && activeCheque && cheque > 0) {
    cheques = cheques.map((entry) => entry.id === activeCheque.id ? {
      ...entry,
      amount: cheque,
      number: String(chequeInput.chequeNumber ?? chequeInput.number ?? entry.number ?? '').trim(),
      bank: String(chequeInput.bankName ?? chequeInput.bank ?? entry.bank ?? '').trim(),
      issued: String(chequeInput.chequeDate ?? chequeInput.issued ?? entry.issued ?? sale.date).slice(0, 10),
      expectedClearanceDate: String(chequeInput.dueDate ?? chequeInput.expectedClearanceDate ?? entry.expectedClearanceDate ?? '').slice(0, 10),
    } : entry)
  } else if (input.payments && activeCheque && cheque === 0) {
    const timestamp = now()
    cheques = cheques.map((entry) => entry.id === activeCheque.id ? { ...entry, amount: 0, status: 'Cancelled', cancelledAt: timestamp, statusHistory: [...(entry.statusHistory || []), { status: 'Cancelled', date: timestamp, remarks: 'Cheque removed while editing sale bill' }] } : entry)
  } else if (input.payments && cheque > 0) {
    cheques = [record('cheque', {
      direction: 'received', partyType: 'customer', partyId: customerId, party: updated.customer, amount: cheque,
      issued: String(chequeInput.chequeDate ?? chequeInput.issued ?? sale.date).slice(0, 10),
      bank: String(chequeInput.bankName ?? chequeInput.bank ?? '').trim(), number: String(chequeInput.chequeNumber ?? chequeInput.number ?? '').trim(),
      expectedClearanceDate: String(chequeInput.dueDate ?? chequeInput.expectedClearanceDate ?? '').slice(0, 10), sourceType: 'sale', referenceId: sale.id, status: 'Pending',
    }), ...cheques]
  }
  const next = { ...database, sales: database.sales.map((entry) => entry.id === sale.id ? updated : entry), products, customers, payments, cheques, stockMovements: [...retainedMovements, ...updatedMovements], auditHistory: addAudit(database, 'sale-bill-update', sale.id, `Bill ${sale.number} items, quantities, rates or payment split updated`) }
  return { database: next, record: updated }
}

export function nextDocumentNumber(database, key, prefix) {
  const value = Number(database.counters?.[key] || 0) + 1
  return `${prefix}-${String(value).padStart(4, '0')}`
}

export function filterByDateRange(rows, from, to) {
  return rows.filter((entry) => {
    const date = String(entry.date || '').slice(0, 10)
    if (from && date < from) return false
    if (to && date > to) return false
    return true
  })
}

export function searchSales(database, query = '') {
  const needle = String(query).trim().toLowerCase()
  if (!needle) return database.sales
  return database.sales.filter((sale) => {
    const haystack = [sale.number, sale.padInvoiceNumber, sale.customer, sale.customerPhone, sale.id, ...(sale.items || []).map((item) => item.code), ...(sale.items || []).map((item) => item.name)].join(' ').toLowerCase()
    return haystack.includes(needle)
  })
}

export function buildThermalInvoice(database, saleId) {
  const sale = database.sales.find((entry) => entry.id === saleId)
  if (!sale) throw new Error('Sale could not be found.')
  const settings = database.settings || {}
  const customer = database.customers.find((entry) => entry.id === sale.customerId)
  return {
    shopName: settings.shopName || 'Fezu ERP',
    receiptFooter: settings.receiptFooter || 'Thank you',
    sale,
    cheques: database.cheques.filter((entry) => entry.referenceId === sale.id),
    customer: { ...(customer || { name: sale.customer }), phone: sale.customerPhone || customer?.phone || '', address: sale.customerAddress || customer?.address || '' },
    reprint: true,
  }
}

export function periodBounds(period, date = localDateString()) {
  const current = new Date(`${date}T00:00:00`)
  if (period === 'weekly') {
    const start = new Date(current)
    start.setDate(current.getDate() - 6)
    return { from: localDateString(start), to: date }
  }
  if (period === 'monthly') {
    const start = new Date(current.getFullYear(), current.getMonth(), 1)
    return { from: localDateString(start), to: date }
  }
  return { from: date, to: date }
}

export function calculateReports(database, { from, to, period } = {}) {
  const bounds = from || to ? { from: from || '', to: to || '' } : periodBounds(period || 'daily')
  const sales = filterByDateRange(database.sales, bounds.from, bounds.to)
  const purchases = filterByDateRange(database.purchases, bounds.from, bounds.to)
  const expenses = filterByDateRange(database.expenses, bounds.from, bounds.to)
  const payments = filterByDateRange(database.payments, bounds.from, bounds.to)
  const subset = { ...financialPeriodDatabase(database, bounds.from, bounds.to), purchases, expenses, payments }
  return {
    period: period || 'custom',
    from: bounds.from,
    to: bounds.to,
    totals: calculateBusinessTotals(subset),
    salesCount: sales.length,
    purchaseCount: purchases.length,
    cashCollected: payments.filter((entry) => entry.method === 'cash' && entry.type === 'customer-payment').reduce((sum, entry) => sum + Number(entry.amount || 0), 0),
    bankCollected: payments.filter((entry) => entry.method === 'bank' && entry.type === 'customer-payment').reduce((sum, entry) => sum + Number(entry.amount || 0), 0),
  }
}

export function stockAudit(database) {
  return database.products.map((product) => ({
    id: product.id,
    name: product.name,
    code: product.code,
    batchNumber: product.batchNumber || '',
    purchaseId: product.purchaseId || '',
    rackLocation: product.rackLocation || '',
    available: Number(product.stockQuantity || 0) - Number(product.reservedQuantity || 0),
    reserved: Number(product.reservedQuantity || 0),
    defective: Number(product.defectiveQuantity || 0),
    stockQuantity: Number(product.stockQuantity || 0),
    averageCost: Number(product.averageCost || 0),
    salePrice: Number(product.salePrice || 0),
    stockValue: Number(product.stockQuantity || 0) * Number(product.averageCost || 0),
  }))
}

export function accountAudit(database) {
  return {
    customers: database.customers.map((account) => ({ ...calculateAccountLedger(database, 'customer', account.id), id: account.id, name: account.name, storedBalance: Number(account.balance || 0) })),
    suppliers: database.suppliers.map((account) => ({ ...calculateAccountLedger(database, 'supplier', account.id), id: account.id, name: account.name, storedBalance: Number(account.balance || 0) })),
  }
}

export function supplierStatement(database, supplierId) {
  const supplier = database.suppliers.find((entry) => entry.id === supplierId)
  if (!supplier) throw new Error('Supplier could not be found.')
  const ledger = calculateAccountLedger(database, 'supplier', supplierId)
  return {
    supplier,
    ledger,
    stock: database.products.filter((product) => product.supplierId === supplierId),
    purchases: database.purchases.filter((entry) => entry.supplierId === supplierId),
    payments: database.payments.filter((entry) => entry.supplierId === supplierId),
    cheques: database.cheques.filter((entry) => entry.partyId === supplierId),
    pendingCheques: database.cheques.filter((entry) => entry.partyId === supplierId && entry.status === 'Pending'),
    clearedCheques: database.cheques.filter((entry) => entry.partyId === supplierId && entry.status === 'Cleared'),
    returns: database.supplierReturns.filter((entry) => entry.supplierId === supplierId),
  }
}

export function customerStatement(database, customerId) {
  const customer = database.customers.find((entry) => entry.id === customerId)
  if (!customer) throw new Error('Customer could not be found.')
  return {
    customer,
    ledger: calculateAccountLedger(database, 'customer', customerId),
    sales: database.sales.filter((entry) => entry.customerId === customerId),
    payments: database.payments.filter((entry) => entry.customerId === customerId),
    returns: database.returns.filter((entry) => entry.customerId === customerId),
    cheques: database.cheques.filter((entry) => entry.partyId === customerId),
    installments: (database.installments || []).filter((entry) => entry.customerId === customerId),
  }
}

export function bankSummary(database, date) {
  const sameDate = (entry) => !date || entry.date === date
  const bankIn = database.payments.filter((entry) => sameDate(entry) && entry.type === 'customer-payment' && (entry.method === 'bank' || entry.method === 'cheque-cleared')).reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  const bankOut = database.payments.filter((entry) => sameDate(entry) && entry.type === 'supplier-payment' && (entry.method === 'bank' || entry.method === 'cheque-cleared')).reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  const transfers = (database.financeEntries || []).filter((entry) => sameDate(entry) && entry.type === 'transfer').reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  const capital = (database.financeEntries || []).filter((entry) => sameDate(entry) && entry.type === 'capital').reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
  return { date: date || 'all', bankIn, bankOut, transfers, capital, netBank: bankIn + capital - bankOut - transfers }
}

const openChequeStatuses = ['Pending', 'Deposited / Presented', 'Under Clearing', 'Rescheduled']
const chequeRemaining = (cheque) => money(Number(cheque.amount || 0) - Number(cheque.paidOutsideChequeAmount || 0))

function chequeAudit(database, cheque, type, description, actor) {
  return [...database.auditHistory, record('audit', { type, referenceId: cheque.id, description, date: now(), userId: String(actor?._id || ''), userName: actor?.name || '' })]
}

// Money for a cheque that arrived as cash or a bank transfer instead.
export function settleChequeOutside(database, input, actor = null) {
  const cheque = database.cheques.find((entry) => entry.id === input.chequeId)
  if (!cheque) throw new Error('Cheque could not be found.')
  if (!openChequeStatuses.includes(cheque.status || 'Pending')) throw new Error(`A ${String(cheque.status).toLowerCase()} cheque cannot take another payment.`)
  const amount = amountOf(input.settlementAmount)
  const remaining = chequeRemaining(cheque)
  if (!amount) throw new Error('Payment amount must be greater than zero.')
  if (amount > remaining + 0.005) throw new Error(`Payment cannot be more than the remaining Rs. ${remaining.toLocaleString()}.`)
  const method = input.paymentMethod
  if (!['cash', 'bank'].includes(method)) throw new Error('Choose cash or bank for this payment.')
  if (method === 'bank' && !String(input.bankDetails?.bankName || '').trim()) throw new Error('Choose a bank account or enter the bank name.')
  const isCustomer = cheque.partyType === 'customer'
  const collection = isCustomer ? 'customers' : 'suppliers'
  const date = dateOf(input.paymentDate)
  const settled = amount >= remaining - 0.005
  const status = settled ? 'Paid by other method' : cheque.status || 'Pending'
  const remarks = String(input.remarks || '').trim()
  const updated = {
    ...cheque,
    status,
    paidOutsideChequeAmount: money(Number(cheque.paidOutsideChequeAmount || 0) + amount),
    statusHistory: [...(cheque.statusHistory || []), { previousStatus: cheque.status || 'Pending', status, date: now(), userId: String(actor?._id || ''), userName: actor?.name || '', remarks: `Rs. ${amount} received by ${method}${remarks ? `: ${remarks}` : ''}` }],
  }
  let payments = database.payments
  // A cheque given with a delivery was already counted as paid, so only the way it was paid changes.
  if (cheque.appliedToBalance) {
    let left = amount
    payments = payments.map((entry) => {
      if (!left || entry.referenceId !== cheque.referenceId || entry.method !== 'cheque') return entry
      const taken = Math.min(left, Number(entry.amount || 0))
      left = money(left - taken)
      return { ...entry, amount: money(Number(entry.amount) - taken) }
    })
  }
  const payment = record('payment', { type: isCustomer ? 'customer-payment' : 'supplier-payment', accountType: cheque.partyType, method, amount, customerId: isCustomer ? cheque.partyId : undefined, supplierId: isCustomer ? undefined : cheque.partyId, referenceId: cheque.id, date, note: `Cheque ${cheque.number || ''} paid by ${method}`.replace('  ', ' '), ...(method === 'bank' ? { bankDetails: input.bankDetails } : {}) })
  const next = {
    ...database,
    cheques: database.cheques.map((entry) => entry.id === cheque.id ? updated : entry),
    [collection]: cheque.appliedToBalance || !cheque.partyId ? database[collection] : updateBalance(database[collection], cheque.partyId, -amount),
    payments: [payment, ...payments],
    auditHistory: chequeAudit(database, cheque, 'cheque-payment', `Rs. ${amount} for cheque ${cheque.number || ''} received by ${method}`, actor),
  }
  return { database: next, record: updated }
}

export function replaceCheque(database, input, actor = null) {
  const cheque = database.cheques.find((entry) => entry.id === input.chequeId)
  if (!cheque) throw new Error('Cheque could not be found.')
  if (!openChequeStatuses.includes(cheque.status || 'Pending')) throw new Error(`A ${String(cheque.status).toLowerCase()} cheque cannot be replaced.`)
  const number = String(input.number || '').trim()
  const bank = String(input.bank || '').trim()
  if (!number || !bank) throw new Error('Enter the new cheque number and bank.')
  const remaining = chequeRemaining(cheque)
  if (!(remaining > 0)) throw new Error('Nothing remains on this cheque.')
  const { id, createdAt, statusHistory, rescheduleHistory, rescheduleCount, paidOutsideChequeAmount, idempotencyKey, ...kept } = cheque
  const replacement = record('cheque', { ...kept, number, bank, amount: remaining, issued: dateOf(input.issued), expectedClearanceDate: input.expectedClearanceDate ? dateOf(input.expectedClearanceDate) : '', notes: String(input.notes || '').trim(), status: 'Pending', replacesChequeId: cheque.id })
  const updated = { ...cheque, status: 'Cancelled', cancelledAt: now(), replacedByChequeId: replacement.id, statusHistory: [...(cheque.statusHistory || []), { previousStatus: cheque.status || 'Pending', status: 'Cancelled', date: now(), userId: String(actor?._id || ''), userName: actor?.name || '', remarks: `Replaced by cheque ${number}` }] }
  const next = { ...database, cheques: [replacement, ...database.cheques.map((entry) => entry.id === cheque.id ? updated : entry)], auditHistory: chequeAudit(database, cheque, 'cheque-replacement', `Cheque ${cheque.number || ''} replaced by ${number}`, actor) }
  return { database: next, record: replacement }
}

export function settleAndReplaceCheque(database, input, actor = null) {
  const cheque = database.cheques.find((entry) => entry.id === input.chequeId)
  if (cheque && Number(input.settlementAmount) >= chequeRemaining(cheque) - 0.005) throw new Error('Payment amount must be less than the outstanding amount so a balance remains for the new cheque.')
  const settled = settleChequeOutside(database, input, actor)
  return replaceCheque(settled.database, { ...input.replacementCheque, chequeId: input.chequeId }, actor)
}

export function deleteCheque(database, input, actor = null) {
  const cheque = database.cheques.find((entry) => entry.id === input.chequeId)
  if (!cheque) throw new Error('Cheque could not be found.')
  if ((cheque.status || 'Pending') !== 'Pending') throw new Error('Only a pending cheque can be deleted.')
  if (Number(cheque.paidOutsideChequeAmount || 0) > 0) throw new Error('This cheque already has a payment and cannot be deleted.')
  if (cheque.sourceType === 'series') {
    const linked = database.payments.filter((entry) => entry.referenceId === cheque.referenceId && entry.type === 'supplier-payment' && entry.method === 'cheque')
    const amount = money(linked.reduce((sum, entry) => sum + Number(entry.amount || 0), 0))
    const removed = new Set(linked.map((entry) => entry.id))
    return { database: { ...database, suppliers: updateBalance(database.suppliers, cheque.partyId, amount), payments: database.payments.filter((entry) => !removed.has(entry.id)), cheques: database.cheques.filter((entry) => entry.id !== cheque.id), auditHistory: chequeAudit(database, cheque, 'cheque-delete', `Cheque ${cheque.number || ''} of Rs. ${cheque.amount} deleted`, actor) }, record: cheque }
  }
  if (cheque.appliedToBalance) throw new Error('This cheque was counted as payment for a delivery. Record its payment or replace it instead.')
  // The bill keeps its unpaid amount: a cheque only lowers the khata once it clears.
  const sales = cheque.sourceType === 'sale' ? database.sales.map((sale) => sale.id === cheque.referenceId ? { ...sale, payments: { ...sale.payments, cheque: Math.max(0, money(Number(sale.payments?.cheque || 0) - Number(cheque.amount || 0))) } } : sale) : database.sales
  return { database: { ...database, sales, cheques: database.cheques.filter((entry) => entry.id !== cheque.id), auditHistory: chequeAudit(database, cheque, 'cheque-delete', `Cheque ${cheque.number || ''} of Rs. ${cheque.amount} deleted`, actor) }, record: cheque }
}

// An account with any history is only hidden, so its bills and payments stay readable.
export function removeAccount(database, input) {
  const isCustomer = input.accountType === 'customer'
  const key = isCustomer ? 'customers' : 'suppliers'
  const account = database[key].find((entry) => entry.id === input.accountId)
  if (!account) throw new Error(`The ${input.accountType} account could not be found.`)
  const field = isCustomer ? 'customerId' : 'supplierId'
  const linked = Number(account.balance || 0) !== 0 || Number(account.openingBalance || 0) !== 0
    || ['sales', 'purchases', 'payments', 'returns', 'supplierReturns', 'accountAdjustments', 'installments', 'heldOrders', 'claims', 'products'].some((name) => (database[name] || []).some((entry) => entry[field] === account.id))
    || database.cheques.some((entry) => entry.partyId === account.id)
  const updated = { ...account, active: false }
  const rows = linked ? database[key].map((entry) => entry.id === account.id ? updated : entry) : database[key].filter((entry) => entry.id !== account.id)
  return { database: { ...database, [key]: rows, auditHistory: addAudit(database, `${input.accountType}-remove`, account.id, `${account.name} ${linked ? 'deactivated' : 'deleted'}`) }, record: updated }
}

export function archiveProduct(database, input) {
  const product = database.products.find((entry) => entry.id === input.productId)
  if (!product) throw new Error('Product could not be found.')
  if (Number(product.reservedQuantity || 0) > 0) throw new Error('This item is reserved by a held bill. Complete or cancel that bill first.')
  const updated = { ...product, active: false }
  return { database: { ...database, products: database.products.map((entry) => entry.id === product.id ? updated : entry), auditHistory: addAudit(database, 'product-archive', product.id, `Product ${product.name} removed from active stock`) }, record: updated }
}

export function addDefectiveStock(database, input) {
  const quantity = positiveQuantity(input.quantity)
  const reason = String(input.reason || '').trim()
  const existing = input.productId ? database.products.find((entry) => entry.id === input.productId) : null
  if (input.productId && !existing) throw new Error('Product could not be found.')
  const article = String(input.article || '').trim()
  const brandName = String(input.brandName || '').trim()
  const product = existing || record('product', { name: article || brandName || 'Defective suit', article, brandName, code: article || makeId('sku'), categoryId: null, batchNumber: String(input.batchNumber || '').trim(), stockQuantity: 0, reservedQuantity: 0, defectiveQuantity: 0, averageCost: amountOf(input.averageCost || 0), salePrice: 0, supplierId: null, rackLocation: '', active: true })
  const updated = { ...product, defectiveQuantity: Number(product.defectiveQuantity || 0) + quantity }
  const products = existing ? database.products.map((entry) => entry.id === product.id ? updated : entry) : [updated, ...database.products]
  const next = { ...database, products, stockMovements: addMovement(database, { productId: product.id, type: 'defective-added', quantity, referenceId: product.id, date: dateOf(input.date), note: reason }), auditHistory: addAudit(database, 'defective-stock', product.id, `${quantity} defective units added for ${product.name}${reason ? `: ${reason}` : ''}`) }
  return { database: next, record: updated }
}

const purchaseToken = (purchase) => JSON.stringify([purchase?.id, purchase?.items, purchase?.date, purchase?.padNumber, purchase?.payments, purchase?.cheques, purchase?.appendOperations])

// Receives extra items through the normal path, then folds them into the delivery they belong to.
function addItemsToPurchase(database, purchase, items) {
  const received = receivePurchase(database, { supplierId: purchase.supplierId, date: purchase.date, padNumber: purchase.padNumber, items })
  const extra = received.record
  const moveReference = (entry) => entry.referenceId === extra.id ? { ...entry, referenceId: purchase.id } : entry
  const merged = { ...purchase, items: [...purchase.items, ...extra.items], total: money(Number(purchase.total || 0) + extra.total), due: money(Number(purchase.due || 0) + extra.due) }
  const next = {
    ...received.database,
    purchases: received.database.purchases.filter((entry) => entry.id !== extra.id).map((entry) => entry.id === purchase.id ? merged : entry),
    stockMovements: received.database.stockMovements.map(moveReference),
    products: received.database.products.map((entry) => entry.purchaseId === extra.id ? { ...entry, purchaseId: purchase.id } : entry),
    auditHistory: database.auditHistory,
  }
  return { database: next, purchase: merged }
}

export function updatePurchase(database, input) {
  const purchase = database.purchases.find((entry) => entry.id === input.purchaseId)
  if (!purchase) throw new Error('Delivery could not be found.')
  if (input.appendStock) {
    const key = String(input.appendIdempotencyKey || '')
    if (key && (purchase.appendOperations || []).includes(key)) return { database, record: purchase }
    const added = addItemsToPurchase(database, purchase, input.appendItems)
    const updated = { ...added.purchase, appendOperations: [...(purchase.appendOperations || []), ...(key ? [key] : [])] }
    return { database: { ...added.database, purchases: added.database.purchases.map((entry) => entry.id === purchase.id ? updated : entry), auditHistory: addAudit(database, 'purchase-update', purchase.id, `Stock added to delivery ${receivingLabel(purchase)}`) }, record: updated }
  }
  if (input.expectedPurchaseToken && input.expectedPurchaseToken !== purchaseToken(purchase)) throw new Error('This delivery changed on another screen. Close it and open it again.')
  if (!Array.isArray(input.items) || !input.items.length) throw new Error('A delivery must keep at least one item.')
  const date = dateOf(input.date ?? purchase.date)
  const oldItems = purchase.items || []
  const lineKey = (item, index) => item.lineId || `legacy-line-${index}`
  const oldKeys = oldItems.map(lineKey)
  const submitted = new Map(input.items.filter((item) => oldKeys.includes(item.lineId)).map((item) => [item.lineId, item]))
  const added = input.items.filter((item) => !oldKeys.includes(item.lineId)).map(({ lineId, id, ...item }) => item)
  let products = database.products
  const kept = []
  const movementQuantity = new Map()
  oldItems.forEach((item, index) => {
    const change = submitted.get(oldKeys[index])
    const quantity = change ? positiveQuantity(change.quantity) : 0
    const unitCost = change ? amountOf(change.unitCost ?? item.unitCost) : Number(item.unitCost || 0)
    const salePrice = change ? amountOf(change.salePrice ?? item.salePrice ?? 0) : 0
    const returned = database.supplierReturns.filter((entry) => entry.purchaseId === purchase.id && (entry.purchaseItemId ? entry.purchaseItemId === item.lineId : entry.productId === item.productId)).reduce((sum, entry) => sum + Number(entry.quantity || 0), 0)
    if (quantity < returned) throw new Error(`${item.productName || 'This item'} already has ${returned} returned to the supplier.`)
    const product = products.find((entry) => entry.id === item.productId)
    if (!product) throw new Error(`${item.productName || 'A delivery item'} is no longer in stock records.`)
    const stock = Number(product.stockQuantity || 0)
    const nextStock = stock + quantity - Number(item.quantity || 0)
    if (nextStock < Number(product.reservedQuantity || 0)) throw new Error(`${item.productName || product.name}: some of this stock is already sold or reserved, so the quantity cannot go that low.`)
    const value = stock * Number(product.averageCost || 0) - Number(item.quantity || 0) * Number(item.unitCost || 0) + quantity * unitCost
    const text = (key, fallback) => change?.[key] == null ? fallback : String(change[key]).trim()
    products = products.map((entry) => entry.id !== product.id ? entry : {
      ...entry,
      stockQuantity: nextStock,
      averageCost: nextStock > 0 && value >= 0 ? value / nextStock : unitCost,
      ...(change ? { name: text('productName', entry.name) || entry.name, code: text('code', text('articleNumber', entry.code)) || entry.code, salePrice: salePrice || Number(entry.salePrice || 0), size: text('size', entry.size), season: text('season', entry.season), rackLocation: text('rackLocation', entry.rackLocation), arrivalDate: entry.purchaseId === purchase.id ? date : entry.arrivalDate } : {}),
      ...(change && entry.productType === 'tan' ? { buyPricePerMeter: unitCost / Number(entry.metersPerTan || 1), salePricePerMeter: (salePrice || Number(entry.salePrice || 0)) / Number(entry.metersPerTan || 1) } : {}),
    })
    if (change) kept.push({ ...item, lineId: oldKeys[index], quantity, unitCost, salePrice, productName: text('productName', item.productName) || item.productName, code: text('code', text('articleNumber', item.code)) || item.code, size: text('size', item.size), season: text('season', item.season), rackLocation: text('rackLocation', item.rackLocation), padNumber: text('padNumber', item.padNumber), ...(item.productType === 'tan' ? { buyPricePerMeter: unitCost / Number(item.metersPerTan || 1), salePricePerMeter: salePrice / Number(item.metersPerTan || 1) } : {}) })
    const pending = movementQuantity.get(item.productId) || []
    movementQuantity.set(item.productId, [...pending, quantity])
  })
  const stockMovements = database.stockMovements.flatMap((entry) => {
    if (entry.type !== 'purchase' || entry.referenceId !== purchase.id || !movementQuantity.get(entry.productId)?.length) return [entry]
    const quantity = movementQuantity.get(entry.productId).shift()
    return quantity ? [{ ...entry, quantity, date }] : []
  })
  const base = { ...purchase, date, padNumber: input.padNumber == null ? purchase.padNumber : String(input.padNumber).trim(), items: kept, total: money(kept.reduce((sum, item) => sum + item.quantity * item.unitCost, 0)), due: 0 }
  let working = { ...database, products, stockMovements, purchases: database.purchases.map((entry) => entry.id === purchase.id ? base : entry) }
  let current = base
  if (added.length) {
    const result = addItemsToPurchase(working, base, added)
    working = result.database
    current = result.purchase
  }
  const cash = amountOf(input.payments?.cash ?? purchase.payments?.cash ?? 0)
  const bank = amountOf(input.payments?.bank ?? purchase.payments?.bank ?? 0)
  const cheque = amountOf(input.payments?.cheque ?? purchase.payments?.cheque ?? 0)
  if (cash + bank + cheque > current.total + 0.005) throw new Error('Combined payments cannot exceed the purchase total.')
  const linked = working.cheques.filter((entry) => entry.sourceType === 'purchase' && entry.referenceId === purchase.id)
  const active = linked.filter((entry) => entry.status !== 'Cancelled')
  const rows = (Array.isArray(input.cheques) ? input.cheques : []).filter((entry) => Number(entry.amount) > 0)
  const chequeText = (list) => JSON.stringify(list.map((entry) => [String(entry.number || '').trim(), String(entry.bank || '').trim(), Number(entry.amount), String(entry.issued || ''), String(entry.expectedClearanceDate || '')]))
  const chequesChanged = Array.isArray(input.cheques) && chequeText(rows) !== chequeText(active)
  if (chequesChanged && active.some((entry) => entry.status !== 'Pending' || Number(entry.paidOutsideChequeAmount || 0) > 0)) throw new Error('A cheque on this delivery is already in progress. Change it in the cheque register.')
  if (chequesChanged && rows.some((entry) => !String(entry.number || '').trim() || !String(entry.bank || '').trim())) throw new Error('Each cheque needs a number, bank and positive amount.')
  if ((chequesChanged || !active.length) && Math.abs(rows.reduce((sum, entry) => sum + Number(entry.amount), 0) - cheque) > 0.005) throw new Error('Cheque entries must add up to the cheque payment amount.')
  const bankDetails = bank > 0 ? { bankName: String(input.bankDetails?.bankName ?? purchase.bankDetails?.bankName ?? '').trim(), accountNumber: String(input.bankDetails?.accountNumber ?? purchase.bankDetails?.accountNumber ?? '').trim(), amount: bank } : null
  if (bankDetails && !bankDetails.bankName) throw new Error('Select a bank/account or enter a bank name for the bank payment.')
  const supplier = working.suppliers.find((entry) => entry.id === purchase.supplierId)
  const cheques = chequesChanged
    ? [...rows.map((entry) => record('cheque', { direction: 'given', partyType: 'supplier', partyId: supplier?.id, party: supplier?.name || '', number: String(entry.number).trim(), bank: String(entry.bank).trim(), amount: Number(entry.amount), issued: dateOf(entry.issued || date), expectedClearanceDate: entry.expectedClearanceDate || '', referenceId: purchase.id, sourceType: 'purchase', appliedToBalance: true, status: 'Pending' })), ...working.cheques.filter((entry) => !active.includes(entry))]
    : working.cheques
  // Payments follow the delivery's split. What was later paid for a cheque in cash or bank has its own entry.
  const settledOutside = active.reduce((sum, entry) => sum + Number(entry.paidOutsideChequeAmount || 0), 0)
  let payments = working.payments.filter((entry) => !(entry.type === 'supplier-payment' && entry.referenceId === purchase.id && ['cash', 'bank', 'cheque'].includes(entry.method)))
  if (supplier) for (const [method, amount] of [['cash', cash], ['bank', bank], ['cheque', money(cheque - settledOutside)]]) {
    if (amount > 0) payments = addPayment({ ...working, payments }, { type: 'supplier-payment', method, amount, ...(method === 'bank' ? { bankDetails } : {}), supplierId: supplier.id, referenceId: purchase.id, date })
  }
  const due = Math.max(0, money(current.total - cash - bank - cheque))
  const updated = { ...current, payments: { cash, bank, cheque }, bankDetails, cheques: chequesChanged ? rows.map(({ number, bank: chequeBank, amount, issued, expectedClearanceDate }) => ({ number, bank: chequeBank, amount: Number(amount), issued, expectedClearanceDate: expectedClearanceDate || '' })) : purchase.cheques || [], paid: cash + bank + cheque, due }
  // addItemsToPurchase already put the new items' cost on the supplier; the rest is the difference.
  const alreadyAdded = Number(current.due || 0)
  const suppliers = supplier ? updateBalance(working.suppliers, supplier.id, due - Number(purchase.due || 0) - alreadyAdded) : working.suppliers
  const next = { ...working, suppliers, payments, cheques, purchases: working.purchases.map((entry) => entry.id === purchase.id ? updated : entry), auditHistory: addAudit(database, 'purchase-update', purchase.id, `Delivery ${receivingLabel(purchase)} updated`) }
  return { database: next, record: updated }
}
