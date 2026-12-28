# FezuERP server: guide for whoever works on it next

Read `README.md` for structure and local setup. The website is GitHub `fezu22/FEZU_ERP-F`; its `AGENTS.md` lists every place and the owner's decisions. The owner writes Roman Urdu / Hindi: answer in simple Roman Urdu.

## Live
- Cloudflare Worker `fezu-erp-api`, D1 database `fezu-erp`, one Durable Object `ShopApi` that also holds the WhatsApp connection.
- Go live: `npm test`, then `npx wrangler login` once, then `npm run deploy`. Pushing to GitHub does not deploy the server.
- The secrets `JWT_SECRET` and `INTERNAL_SECRET` are already on the Worker. Do not replace them: a new `JWT_SECRET` signs everyone out.
- The old code can keep answering for several minutes after a deploy (six were seen once). Then check `/api/health` and that WhatsApp is still connected in the app.
- `docedit` and `docedit-db` in the same Cloudflare account belong to something else. Leave them alone.

## Code
- `src/domain/businessLogic.js`: all shop rules, as functions from old data to new data. The website has a copy of the calculations.
- `src/routes/*`: call `mutate(...)`, which saves only the changed rows. A repeated save returns the first record.
- `src/whatsapp/`: the customer gets a separate message for everything that touches their khata: welcome, bill, bill change, return, payment, balance entry, cheque received / cleared / bounced / cancelled. `src/domain/whatsappEvents.js` decides which. The PDF is sent when the balance moved. The statement lists khata entries only, in Urdu and English. WhatsApp must stay connected after one link; never connect the same login from a second place.

## Known, not changed
- Bills entered as one total amount have cost 0, so profit shows too high for them.
- New staff accounts start with wide permissions. There is no limit on wrong login attempts. A login lasts 7 days.
- `npm audit` reports 3 vulnerabilities (2 moderate, 1 high) in packages.

Never test by saving on live data, and never put secrets in this repository.
