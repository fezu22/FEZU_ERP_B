// Which payments a command took from customers.
export function receivedPayments(command, record, database) {
  if (command === 'account-payment') return record.type === 'customer-payment' ? [record] : []
  if (command === 'bulk-recovery') return record
  if (command === 'installment-payment') return (database.payments || []).filter((entry) => entry.referenceId === record.id).slice(0, 1)
  return []
}

// The records the WhatsApp service needs for its message and statement, or null when this
// command sends nothing.
export function whatsappJob(command, record, database) {
  if (!record || database.settings?.whatsappNotifications === false) return null
  let customerIds = []
  if (command === 'create-customer') customerIds = [record.id]
  else if (command === 'create-sale' && record.customerId) customerIds = [record.customerId]
  else customerIds = receivedPayments(command, record, database).map((payment) => payment.customerId)
  const wanted = new Set(customerIds.filter(Boolean))
  if (!wanted.size) return null
  return {
    settings: { shopName: database.settings?.shopName },
    customers: database.customers.filter((entry) => wanted.has(entry.id)),
    sales: database.sales.filter((entry) => wanted.has(entry.customerId)),
    payments: database.payments.filter((entry) => wanted.has(entry.customerId)),
    returns: (database.returns || []).filter((entry) => wanted.has(entry.customerId)),
    accountAdjustments: (database.accountAdjustments || []).filter((entry) => wanted.has(entry.customerId)),
  }
}
