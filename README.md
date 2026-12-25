# Fezu ERP Backend

Everything runs on Cloudflare: the API and the WhatsApp connection on Workers, the data in a D1 (SQL) database.

- `src/worker.js`: entry point. All requests go through one Durable Object near the shop, so saves run one after another and the data stays in memory.
- `src/store/snapshotStore.js`: loads the data and writes only the rows a save changed, in one transaction.
- `migrations/`: the SQL tables.
- `src/whatsapp/`: WhatsApp connection, messages and PDF statements. An alarm every 45 seconds keeps the connection open. `scripts/prepareWhatsApp.mjs` and `workerSocket.js` make the Baileys library work on Cloudflare.

## Local setup

1. `npm install`
2. Create `.dev.vars` with `JWT_SECRET` (at least 32 characters).
3. `npm run db:local`, then `npm run dev`. The API answers on port 8787.
4. The first account is created with `POST /api/auth/register`, which only works while there are no users.
5. `npm test`

## API groups

- `/api/auth`: bootstrap registration, login, current user, and user administration
- `/api/sales`: sale creation, invoice lookup/reprint data, search, and numbering
- `/api/products` and `/api/purchases`: stock, adjustments, batch receiving, and movements
- `/api/customers` and `/api/suppliers`: account detail, statements, payments, and recovery
- `/api/cheques` and `/api/returns`: cheque lifecycle, customer returns, and supplier returns
- `/api/orders` and `/api/claims`: held orders, reservations, partial delivery, and defect claims
- `/api/finance`: expenses, drawings/transfers, daily closing, bulk recovery, and installments
- `/api/reports`: period summaries, closing calculations, stock audit, and account ledgers
- `/api/admin`: settings, JSON backup/restore, and audit history

All business routes require a bearer token and the corresponding user permission. The health and authentication routes are public.

## Deployment

- API: set the secrets `JWT_SECRET` and `INTERNAL_SECRET` on the Worker, run `npx wrangler d1 migrations apply fezu-erp --remote`, then `npm run deploy`. `CORS_ORIGIN` in `wrangler.jsonc` lists the allowed websites.
- Free plan: one always-on instance uses about 10,800 of the 13,000 GB-s allowed per day. Do not add a second one, and never connect the same WhatsApp login from two places.
- Frontend: set `VITE_API_URL` to the Worker address ending in `/api`.
