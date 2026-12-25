export const ARRAY_COLLECTIONS = [
  'products',
  'tanTypes',
  'categories',
  'customers',
  'suppliers',
  'sales',
  'purchases',
  'returns',
  'supplierReturns',
  'payments',
  'accountAdjustments',
  'cheques',
  'expenses',
  'heldOrders',
  'claims',
  'stockMovements',
  'stockAudits',
  'dailyClosings',
  'auditHistory',
  'financeEntries',
  'installments',
  'bankAccounts',
  'bankTransactions',
  'bankBalanceRecords',
]

export const OBJECT_KEYS = ['settings', 'business', 'counters']

export const tableFor = (collection) => collection.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
