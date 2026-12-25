-- Business records. `doc` holds the full record; the generated columns expose its main fields to SQL.
-- `seq` keeps the order the app lists records in.

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  name GENERATED ALWAYS AS (json_extract(doc, '$.name')) VIRTUAL,
  code GENERATED ALWAYS AS (json_extract(doc, '$.code')) VIRTUAL,
  batch_number GENERATED ALWAYS AS (json_extract(doc, '$.batchNumber')) VIRTUAL,
  purchase_id GENERATED ALWAYS AS (json_extract(doc, '$.purchaseId')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE tan_types (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  name GENERATED ALWAYS AS (json_extract(doc, '$.name')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  name GENERATED ALWAYS AS (json_extract(doc, '$.name')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  name GENERATED ALWAYS AS (json_extract(doc, '$.name')) VIRTUAL,
  phone GENERATED ALWAYS AS (json_extract(doc, '$.phone')) VIRTUAL,
  balance GENERATED ALWAYS AS (json_extract(doc, '$.balance')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE suppliers (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  name GENERATED ALWAYS AS (json_extract(doc, '$.name')) VIRTUAL,
  phone GENERATED ALWAYS AS (json_extract(doc, '$.phone')) VIRTUAL,
  balance GENERATED ALWAYS AS (json_extract(doc, '$.balance')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE sales (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  number GENERATED ALWAYS AS (json_extract(doc, '$.number')) VIRTUAL,
  customer_id GENERATED ALWAYS AS (json_extract(doc, '$.customerId')) VIRTUAL,
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL,
  total GENERATED ALWAYS AS (json_extract(doc, '$.total')) VIRTUAL,
  paid GENERATED ALWAYS AS (json_extract(doc, '$.paid')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  supplier_id GENERATED ALWAYS AS (json_extract(doc, '$.supplierId')) VIRTUAL,
  batch_number GENERATED ALWAYS AS (json_extract(doc, '$.batchNumber')) VIRTUAL,
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL,
  total GENERATED ALWAYS AS (json_extract(doc, '$.total')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE returns (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  sale_id GENERATED ALWAYS AS (json_extract(doc, '$.saleId')) VIRTUAL,
  customer_id GENERATED ALWAYS AS (json_extract(doc, '$.customerId')) VIRTUAL,
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE supplier_returns (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  supplier_id GENERATED ALWAYS AS (json_extract(doc, '$.supplierId')) VIRTUAL,
  batch_number GENERATED ALWAYS AS (json_extract(doc, '$.batchNumber')) VIRTUAL,
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  type GENERATED ALWAYS AS (json_extract(doc, '$.type')) VIRTUAL,
  customer_id GENERATED ALWAYS AS (json_extract(doc, '$.customerId')) VIRTUAL,
  supplier_id GENERATED ALWAYS AS (json_extract(doc, '$.supplierId')) VIRTUAL,
  method GENERATED ALWAYS AS (json_extract(doc, '$.method')) VIRTUAL,
  amount GENERATED ALWAYS AS (json_extract(doc, '$.amount')) VIRTUAL,
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE cheques (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  number GENERATED ALWAYS AS (json_extract(doc, '$.number')) VIRTUAL,
  status GENERATED ALWAYS AS (json_extract(doc, '$.status')) VIRTUAL,
  direction GENERATED ALWAYS AS (json_extract(doc, '$.direction')) VIRTUAL,
  expected_clearance_date GENERATED ALWAYS AS (json_extract(doc, '$.expectedClearanceDate')) VIRTUAL,
  amount GENERATED ALWAYS AS (json_extract(doc, '$.amount')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE expenses (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  category GENERATED ALWAYS AS (json_extract(doc, '$.category')) VIRTUAL,
  amount GENERATED ALWAYS AS (json_extract(doc, '$.amount')) VIRTUAL,
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE held_orders (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  customer_id GENERATED ALWAYS AS (json_extract(doc, '$.customerId')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE claims (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  product_id GENERATED ALWAYS AS (json_extract(doc, '$.productId')) VIRTUAL,
  status GENERATED ALWAYS AS (json_extract(doc, '$.status')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  product_id GENERATED ALWAYS AS (json_extract(doc, '$.productId')) VIRTUAL,
  quantity GENERATED ALWAYS AS (json_extract(doc, '$.quantity')) VIRTUAL,
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE stock_audits (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE daily_closings (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL,
  type GENERATED ALWAYS AS (json_extract(doc, '$.type')) VIRTUAL,
  amount GENERATED ALWAYS AS (json_extract(doc, '$.amount')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE audit_history (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  type GENERATED ALWAYS AS (json_extract(doc, '$.type')) VIRTUAL,
  module GENERATED ALWAYS AS (json_extract(doc, '$.module')) VIRTUAL,
  action GENERATED ALWAYS AS (json_extract(doc, '$.action')) VIRTUAL,
  user_id GENERATED ALWAYS AS (json_extract(doc, '$.userId')) VIRTUAL,
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE finance_entries (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  type GENERATED ALWAYS AS (json_extract(doc, '$.type')) VIRTUAL,
  method GENERATED ALWAYS AS (json_extract(doc, '$.method')) VIRTUAL,
  amount GENERATED ALWAYS AS (json_extract(doc, '$.amount')) VIRTUAL,
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE installments (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  customer_id GENERATED ALWAYS AS (json_extract(doc, '$.customerId')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE bank_accounts (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  name GENERATED ALWAYS AS (json_extract(doc, '$.name')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE bank_transactions (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  account_id GENERATED ALWAYS AS (json_extract(doc, '$.accountId')) VIRTUAL,
  type GENERATED ALWAYS AS (json_extract(doc, '$.type')) VIRTUAL,
  amount GENERATED ALWAYS AS (json_extract(doc, '$.amount')) VIRTUAL,
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL
) WITHOUT ROWID;

CREATE TABLE bank_balance_records (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  account_id GENERATED ALWAYS AS (json_extract(doc, '$.accountId')) VIRTUAL,
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL
) WITHOUT ROWID;

CREATE UNIQUE INDEX purchases_batch_number ON purchases (batch_number) WHERE batch_number IS NOT NULL AND batch_number <> '';
CREATE INDEX sales_customer ON sales (customer_id);
CREATE INDEX payments_customer ON payments (customer_id);

-- settings, business and counters
CREATE TABLE meta (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK (json_valid(value))
) WITHOUT ROWID;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'staff')),
  active INTEGER NOT NULL DEFAULT 1,
  permissions TEXT NOT NULL DEFAULT '{}',
  notification_preferences TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  event_key TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('sales', 'stock', 'payments', 'cheques', 'warnings', 'activity')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'important', 'urgent')),
  permission TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT '',
  related_type TEXT NOT NULL DEFAULT '',
  related_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  scheduled_at TEXT,
  delivered_at TEXT,
  read_at TEXT,
  archived_at TEXT,
  UNIQUE (recipient_id, event_key)
) WITHOUT ROWID;
CREATE INDEX notifications_recipient_created ON notifications (recipient_id, created_at DESC);
CREATE INDEX notifications_related ON notifications (related_type, related_id);

CREATE TABLE whatsapp_auth (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;
