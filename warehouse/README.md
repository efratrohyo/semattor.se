# Semattor Warehouse

Wholesaler portal on Cloudflare Workers: https://warehouse-semattor.efrat.workers.dev

- `src/worker.js`: access check, companies, catalogue and stock sync. It only reads from Magento.
- `src/app.*.txt`, `src/index.html.txt`: the page, in the Loom look (prefix `sw-`). Swedish first, English as a button.
- Login: Cloudflare Access mails a one-time code, valid for 7 days. The address must also be an active company on the Wholesale page (table `customers`), checked on every request. `ADMIN_EMAILS` are admins.
- Database: D1 `warehouse-semattor`, tables in `schema.sql`.
- Refresh: no timer (the free plan's 5 cron triggers are taken). Each visit, and each open page once a minute, refreshes what is due: stock after 2 minutes (source `sharespine` only), catalogue after an hour, 2 pages at a time.
- Top sellers: ranking only, Magento product ids in order (key `top` in table `kv`), a snapshot. It does not refresh by itself yet.
- Set in Cloudflare: secrets `MAGENTO_TOKEN` and `API_GATE`, variables `ACCESS_AUD` and `ADMIN_EMAILS`.

Local test: `node test/start-local.mjs <work folder>`, fill the database, then `node test/api.test.mjs`.
