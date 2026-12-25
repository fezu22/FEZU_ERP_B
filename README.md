# Fezu ERP Backend

The API runs on Cloudflare Workers and keeps its data in a Cloudflare D1 (SQL) database. WhatsApp needs a connection that stays open all day, so it runs as a small separate Node service.

- `src/worker.js`: entry point. All requests go through one Durable Object near the shop, so saves run one after another and the data stays in memory.
- `src/store/snapshotStore.js`: loads the data and writes only the rows a save changed, in one transaction.
- `migrations/`: the SQL tables.
- `whatsapp-service/`: WhatsApp connection, messages and PDF statements. It stores its login in the same SQL database through `/internal`.

## Local setup

1. `npm install`
2. Create `.dev.vars` with `JWT_SECRET` (at least 32 characters), `INTERNAL_SECRET` and `WHATSAPP_SERVICE_URL=http://127.0.0.1:5100`.
3. `npm run db:local`, then `npm run dev`. The API answers on port 8787.
4. For WhatsApp: `API_URL=http://localhost:8787 INTERNAL_SECRET=<same value> PORT=5100 npm start`.
5. The first account is created with `POST /api/auth/register`, which only works while there are no users.
6. `npm test`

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

- API: set the secrets `JWT_SECRET`, `INTERNAL_SECRET` and `WHATSAPP_SERVICE_URL` on the Worker, run `npx wrangler d1 migrations apply fezu-erp --remote`, then `npm run deploy`. `CORS_ORIGIN` in `wrangler.jsonc` lists the allowed websites.
- WhatsApp service: any Node host that is always on, started with `npm start`. It needs `API_URL` and `INTERNAL_SECRET`.
- Frontend: set `VITE_API_URL` to the Worker address ending in `/api`.

`whatsapp-service/copyFromMongo.js` is the one-time copy from the old MongoDB database. It only reads MongoDB, and runs when the service starts with `WHATSAPP_PAUSED=true` and `MONGODB_URI`, while the Worker has `IMPORT_ENABLED=true`. Remove all three afterwards.
