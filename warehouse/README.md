# Semattor Warehouse

Wholesaler portal on Cloudflare Workers: https://warehouse-semattor.efrat.workers.dev

- `src/worker.js`: login, customers, catalogue and stock sync. It only reads from Magento.
- `src/app.*.txt`, `src/index.html.txt`: the page.
- Database: D1 `warehouse-semattor`, tables in `schema.sql`.
- Catalogue: reread hourly from the shop's public GraphQL. Stock: every 5 minutes, source `sharespine` only.
- Top sellers: ranking only (key `top` in table `kv`), a snapshot. It does not refresh by itself yet.
- Secrets in Cloudflare: `PEPPER` (never change it, all codes stop working), `MAGENTO_TOKEN`, `API_GATE`.

Local test: put `PEPPER=...` in `.dev.vars`, run `npx wrangler dev`, then `node test/api.test.mjs http://localhost:8787 <admin code>`.
