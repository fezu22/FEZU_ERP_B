-- Balance entries added by hand to a customer's khata, each with its reason.
CREATE TABLE IF NOT EXISTS account_adjustments (
  id TEXT PRIMARY KEY,
  seq REAL NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  customer_id GENERATED ALWAYS AS (json_extract(doc, '$.customerId')) VIRTUAL,
  direction GENERATED ALWAYS AS (json_extract(doc, '$.direction')) VIRTUAL,
  amount GENERATED ALWAYS AS (json_extract(doc, '$.amount')) VIRTUAL,
  date GENERATED ALWAYS AS (json_extract(doc, '$.date')) VIRTUAL
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS account_adjustments_customer ON account_adjustments (customer_id);
