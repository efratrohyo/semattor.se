// Security and API checks. First run test/start-local.mjs.
import assert from 'node:assert/strict';
const [ADMIN, KUND, INGEN, FEL] = [8801, 8802, 8803, 8804].map(p => 'http://localhost:' + p);
const call = (B, p, { body, origin = B, headers = {} } = {}) => fetch(B + p, { ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }), headers: { 'content-type': 'application/json', origin, ...headers } });
let n = 0; const ok = (name, v) => { assert.ok(v, name); n++; console.log('ok', name); };
const list = async () => (await (await call(ADMIN, '/api/admin/customers')).json()).customers;
const mine = async () => (await list()).find(c => c.email === 'kund@example.com');
const old = await mine(); if (old) await call(ADMIN, `/api/admin/customers/${old.id}/delete`, { body: {} });

for (const p of ['/api/me', '/api/catalog', '/api/stock', '/api/admin/customers']) {
  ok('no login, no data: ' + p, (await call(INGEN, p)).status === 403);
  ok('login for another application refused: ' + p, (await call(FEL, p)).status === 403);
  ok('address not on the Wholesale page refused: ' + p, (await call(KUND, p)).status === 403);
}
ok('typed-in identity headers are ignored', (await call(INGEN, '/api/me', { headers: { 'cf-access-authenticated-user-email': 'admin@example.com', 'cf-access-jwt-assertion': 'a.b.c', cookie: 'CF_Authorization=a.b.c' } })).status === 403);
ok('admin login', (await (await call(ADMIN, '/api/me')).json()).admin === true);
for (const b of [{ name: '', email: 'a@b.se' }, { name: 'X', email: 'nope' }, { name: 'X', email: 'a@b.se,c@d.se' }]) ok('bad form refused ' + JSON.stringify(b), (await call(ADMIN, '/api/admin/customers', { body: b })).status === 400);
ok('other site can not post', (await call(ADMIN, '/api/admin/customers', { body: { name: 'X', email: 'x@y.se' }, origin: 'https://evil.example' })).status === 403);
ok('company added', (await call(ADMIN, '/api/admin/customers', { body: { name: 'Test <b>AB</b>', email: ' Kund@Example.com ' } })).status === 200);
ok('same address twice refused', (await call(ADMIN, '/api/admin/customers', { body: { name: 'Y', email: 'kund@example.com' } })).status === 409);
const me = await (await call(KUND, '/api/me')).json();
ok('company gets in and is not admin', me.admin === false && me.name === 'Test <b>AB</b>');
ok('company can not list companies', (await call(KUND, '/api/admin/customers')).status === 403);
ok('company can not add companies', (await call(KUND, '/api/admin/customers', { body: { name: 'Z', email: 'z@z.se' } })).status === 403);
const cr = await call(KUND, '/api/catalog'), txt = await cr.text(), cat = JSON.parse(txt);
ok('catalogue has products', cat.products.length > 1500);
ok('no price fields sent', !/price|"value"/i.test(txt));
ok('catalogue is not resent when unchanged', (await call(KUND, '/api/catalog', { headers: { 'if-none-match': cr.headers.get('etag') } })).status === 304);
const st = await (await call(KUND, '/api/stock')).json(), skus = new Set(cat.products.flatMap(p => p[6].map(v => v[1])));
ok('stock only for catalogue articles', Object.keys(st.qty).length > 1000 && Object.keys(st.qty).every(s => skus.has(s)));
const { id } = await mine();
ok('last seen is saved', (await mine()).last_seen > 0);
await call(ADMIN, `/api/admin/customers/${id}/block`, { body: {} });
ok('blocked company is out at once', (await call(KUND, '/api/stock')).status === 403);
await call(ADMIN, `/api/admin/customers/${id}/open`, { body: {} });
ok('opened company is in again', (await call(KUND, '/api/stock')).status === 200);
await call(ADMIN, `/api/admin/customers/${id}/delete`, { body: {} });
ok('removed company is out', (await call(KUND, '/api/me')).status === 403);
console.log(n + ' checks passed');
