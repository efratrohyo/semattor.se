// Semattor Warehouse: wholesaler portal. Reads Magento only, never writes to it.
import HTML from './index.html.txt';
import CSS from './app.css.txt';
import APP from './app.js.txt';

const MIN = 60e3;
const shop = env => (env.MAGENTO_URL || 'https://www.semattor.se').replace(/\/+$/, '');
// API_GATE is the key that the shop's bot protection accepts from our own tools.
const headers = (env, h = {}) => ({ Accept: 'application/json', 'User-Agent': 'SemattorWarehouse/1.0', ...(env.API_GATE ? { 'x-api-gate': env.API_GATE } : {}), ...h });
const MEDIA = 'https://media.semattor.se/media/catalog/product/cache/';
const SEC = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src https://media.semattor.se data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow', 'strict-transport-security': 'max-age=31536000',
};
const J = (o, status = 200, h = {}) => new Response(typeof o === 'string' ? o : JSON.stringify(o),
  { status, headers: { ...SEC, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', ...h } });
const file = (body, type) => new Response(body, { headers: { ...SEC, 'content-type': type + '; charset=utf-8', 'cache-control': 'no-cache' } });

const get = (env, k) => env.DB.prepare('SELECT v,at FROM kv WHERE k=?').bind(k).first();
const put = (env, k, v) => env.DB.prepare('INSERT INTO kv(k,v,at) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v,at=excluded.at').bind(k, v, Date.now());
// Takes a time slot, so that two requests never run the same sync at once.
async function claim(env, k, ms) {
  const r = await env.DB.prepare("INSERT INTO kv(k,v,at) VALUES(?1,'',?2) ON CONFLICT(k) DO UPDATE SET at=?2 WHERE at<?3").bind(k, Date.now(), Date.now() - ms).run();
  return r.meta.changes > 0;
}

/* ---------- catalogue: the shop's public GraphQL, no key needed ---------- */
const PER = 100, PAGES_PER_RUN = 2; // small steps: the free plan gives little CPU time per request
const money = 'price_range{minimum_price{regular_price{value} final_price{value}}}';
const query = p => `{products(filter:{},sort:{name:ASC},pageSize:${PER},currentPage:${p}){total_count items{id sku name url_key type_id typ_mattor collection_name created_at small_image{url} ${money} ... on ConfigurableProduct{variants{product{id sku name ${money}} attributes{label}}}}}}`;
const pct = x => {
  const m = x.price_range?.minimum_price, r = m?.regular_price?.value, f = m?.final_price?.value;
  return r > 0 && f >= 0 && f < r ? Math.floor((1 - f / r) * 100 + 0.01) : 0;
};
const sizeIn = n => (String(n).match(/((Rund|Oval|Kvadrat|Halvmåne)\s+)?\d+(x\d+)*\s*cm/i) || [''])[0];
export function compact(items) {
  const out = [];
  for (const p of items) {
    if (!p || !p.typ_mattor || !['configurable', 'simple'].includes(p.type_id)) continue;
    const vs = p.type_id === 'simple'
      ? [[p.id, p.sku, sizeIn(p.name), pct(p)]]
      : (p.variants || []).filter(v => v?.product).map(v => [v.product.id, v.product.sku, v.attributes?.[0]?.label || sizeIn(v.product.name), pct(v.product)]);
    if (vs.length) out.push([p.id, p.name, (p.small_image?.url || '').replace(MEDIA, ''), +p.typ_mattor, p.collection_name || '', (p.created_at || '').slice(0, 10), vs]);
  }
  return out;
}
async function syncCatalog(env) {
  if (!await claim(env, 'cat_lock', 20e3)) return;
  const st = JSON.parse((await get(env, 'cat_state'))?.v || 'null') || { gen: Date.now(), page: 1 };
  try {
    for (let i = 0; i < PAGES_PER_RUN; i++) {
      const r = await fetch(shop(env) + '/graphql', {
        method: 'POST', headers: headers(env, { 'content-type': 'application/json', Store: 'se' }),
        body: JSON.stringify({ query: st.page === 1 ? query(1).replace(/}$/, ' customAttributeMetadata(attributes:[{attribute_code:"typ_mattor",entity_type:"4"}]){items{attribute_options{label value}}}}') : query(st.page) }),
        signal: AbortSignal.timeout(25e3),
      });
      if (!r.ok) throw new Error('Katalogen svarade HTTP ' + r.status);
      const txt = await r.text();
      if (!txt.startsWith('{"data"')) throw new Error('Katalogen blockerades: ' + txt.replace(/\s+/g, ' ').slice(0, 120));
      const d = JSON.parse(txt).data, pr = d?.products;
      if (!pr?.items?.length) throw new Error('Katalogen gav ett tomt svar');
      const types = d.customAttributeMetadata?.items?.[0]?.attribute_options;
      if (types?.length) await put(env, 'types', JSON.stringify(Object.fromEntries(types.map(o => [o.value, o.label.trim()])))).run();
      const rows = compact(pr.items);
      await env.DB.prepare('INSERT OR REPLACE INTO chunks(gen,page,v,skus) VALUES(?,?,?,?)')
        .bind(st.gen, st.page, JSON.stringify(rows).slice(1, -1), rows.flatMap(x => x[6].map(v => v[1])).join('\n')).run();
      if (st.page * PER >= pr.total_count) { // whole catalogue read: publish it in one step
        await env.DB.batch([put(env, 'cat_gen', String(st.gen)), put(env, 'cat_state', 'null'), put(env, 'cat_err', ''),
          env.DB.prepare('DELETE FROM chunks WHERE gen<>?').bind(st.gen)]);
        return;
      }
      st.page++;
      await put(env, 'cat_state', JSON.stringify(st)).run();
    }
  } catch (e) {
    // Resume from the failed page next time, but never publish half a catalogue.
    await env.DB.batch([put(env, 'cat_state', JSON.stringify(st)), put(env, 'cat_err', String(e?.message || e).slice(0, 200))]);
  }
}

/* ---------- stock: only the "sharespine" source is the real warehouse quantity ---------- */
async function syncStock(env, every) {
  if (!env.MAGENTO_TOKEN || !await claim(env, 'stock_lock', every)) return;
  try {
    const H = headers(env, { Authorization: 'Bearer ' + env.MAGENTO_TOKEN });
    const f = (i, k, v, c) => `searchCriteria[filter_groups][${i}][filters][0][field]=${k}&searchCriteria[filter_groups][${i}][filters][0][value]=${v}&searchCriteria[filter_groups][${i}][filters][0][condition_type]=${c}&`;
    const all = [];
    for (let p = 1, total = 1; all.length < total; p++) {
      const r = await fetch(shop(env) + '/rest/V1/inventory/source-items?' + f(0, 'source_code', 'sharespine', 'eq') + f(1, 'quantity', '0', 'gt')
        + 'searchCriteria[sortOrders][0][field]=source_item_id&searchCriteria[sortOrders][0][direction]=ASC&searchCriteria[pageSize]=1000&searchCriteria[currentPage]=' + p + '&fields=items[sku,quantity],total_count', { headers: H, signal: AbortSignal.timeout(25e3) });
      if (!r.ok) throw new Error('Lagersaldot svarade HTTP ' + r.status);
      const d = await r.json();
      total = d.total_count;
      if (!d.items?.length) throw new Error('Lagersaldot kom inte fram helt');
      all.push(...d.items);
    }
    const known = new Set((await env.DB.prepare("SELECT skus FROM chunks WHERE gen=(SELECT CAST(v AS INTEGER) FROM kv WHERE k='cat_gen')").all()).results.flatMap(r => r.skus.split('\n')));
    if (!known.size) return;
    const q = {};
    for (const x of all) { const n = Math.floor(+x.quantity || 0); if (n > 0 && known.has(x.sku)) q[x.sku] = n; }
    await env.DB.batch([put(env, 'stock', JSON.stringify(q)), put(env, 'stock_err', '')]);
  } catch (e) { await put(env, 'stock_err', String(e?.message || e).slice(0, 200)).run(); }
}

// There is no timer: every visit, and every open page once a minute, refreshes what is due.
async function refresh(env) {
  const g = await get(env, 'cat_gen'), busy = (await get(env, 'cat_state'))?.v;
  await syncStock(env, 2 * MIN);
  if (!g || Date.now() - g.at > 60 * MIN || (busy && busy !== 'null')) await syncCatalog(env);
}

/* ---------- login: Cloudflare Access mails a one-time code, valid for 7 days. The address must also be on the Wholesale page. ---------- */
async function who(env, ctx) {
  if (!ctx.access || !env.ACCESS_AUD || ctx.access.aud !== env.ACCESS_AUD) return null;
  const email = String((await ctx.access.getIdentity())?.email || '').trim().toLowerCase();
  if (!email) return null;
  if ((env.ADMIN_EMAILS || '').toLowerCase().split(',').map(x => x.trim()).includes(email)) return { admin: true, name: 'Semattor' };
  const c = await env.DB.prepare('SELECT id,name FROM customers WHERE email=? AND active=1').bind(email).first();
  return c && { admin: false, id: c.id, name: c.name }; // checked on every request, so a blocked company is out at once
}

async function admin(req, env, path, body) {
  if (path === '/api/admin/customers' && req.method === 'GET') {
    const r = await env.DB.prepare('SELECT id,name,email,active,created_at,last_seen FROM customers ORDER BY name,email').all();
    const s = Object.fromEntries((await env.DB.prepare("SELECT k,v FROM kv WHERE k IN ('cat_err','stock_err')").all()).results.map(x => [x.k, x.v]));
    return J({ customers: r.results, errors: [s.cat_err, s.stock_err].filter(Boolean), live: !!env.MAGENTO_TOKEN });
  }
  if (req.method !== 'POST') return J({ error: 'method' }, 405);
  if (path === '/api/admin/customers') {
    const name = String(body.name || '').trim().slice(0, 80), email = String(body.email || '').trim().toLowerCase();
    if (!name || email.length > 120 || !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email)) return J({ error: 'form' }, 400);
    const r = await env.DB.prepare('INSERT INTO customers(name,email,created_at) VALUES(?,?,?) ON CONFLICT(email) DO NOTHING').bind(name, email, Date.now()).run();
    return r.meta.changes ? J({ ok: true }) : J({ error: 'exists' }, 409);
  }
  const m = path.match(/^\/api\/admin\/customers\/(\d+)\/(block|open|delete)$/);
  if (!m) return J({ error: 'not found' }, 404);
  const q = m[2] === 'delete' ? env.DB.prepare('DELETE FROM customers WHERE id=?').bind(+m[1]) : env.DB.prepare('UPDATE customers SET active=? WHERE id=?').bind(m[2] === 'open' ? 1 : 0, +m[1]);
  return (await q.run()).meta.changes ? J({ ok: true }) : J({ error: 'not found' }, 404);
}

async function route(req, env, ctx) {
  const u = new URL(req.url), path = u.pathname;
  if (req.method === 'GET') {
    if (path === '/') { ctx.waitUntil(refresh(env)); return file(HTML, 'text/html'); }
    if (path === '/app.css') return file(CSS, 'text/css');
    if (path === '/app.js') return file(APP, 'text/javascript');
    if (path === '/robots.txt') return file('User-agent: *\nDisallow: /\n', 'text/plain');
  }
  if (!path.startsWith('/api/')) return J({ error: 'not found' }, 404);
  let body = {};
  if (req.method !== 'GET') {
    if (req.headers.get('origin') !== u.origin || !(req.headers.get('content-type') || '').startsWith('application/json')) return J({ error: 'origin' }, 403);
    try { body = JSON.parse((await req.text()).slice(0, 5000)) || {}; } catch { return J({ error: 'json' }, 400); }
  }
  const me = await who(env, ctx);
  if (!me) return J({ error: 'noaccess' }, 403);
  if (path === '/api/me') {
    if (!me.admin) ctx.waitUntil(env.DB.prepare('UPDATE customers SET last_seen=? WHERE id=?').bind(Date.now(), me.id).run());
    return J({ name: me.name, admin: me.admin });
  }
  if (path === '/api/catalog') {
    const gen = (await get(env, 'cat_gen'))?.v || '0', tag = `"${gen}"`;
    const h = { etag: tag, 'cache-control': 'private, no-cache' };
    if ((req.headers.get('if-none-match') || '').includes(tag)) return new Response(null, { status: 304, headers: { ...SEC, ...h } });
    const [c, t] = await env.DB.batch([env.DB.prepare('SELECT v FROM chunks WHERE gen=? ORDER BY page').bind(+gen), env.DB.prepare("SELECT v FROM kv WHERE k='types'")]);
    return J(`{"gen":${+gen},"media":${JSON.stringify(MEDIA)},"types":${t.results[0]?.v || '{}'},"products":[${c.results.map(r => r.v).filter(Boolean).join(',')}]}`, 200, h);
  }
  if (path === '/api/stock') {
    ctx.waitUntil(refresh(env));
    const [s, t, g] = await Promise.all([get(env, 'stock'), get(env, 'top'), get(env, 'cat_gen')]);
    return J(`{"gen":${+(g?.v || 0)},"at":${s?.at || 0},"qty":${s?.v || '{}'},"topAt":${t?.at || 0},"top":${t?.v || '[]'}}`);
  }
  if (path.startsWith('/api/admin/')) return me.admin ? admin(req, env, path, body) : J({ error: 'forbidden' }, 403);
  return J({ error: 'not found' }, 404);
}

export default {
  async fetch(req, env, ctx) {
    try { return await route(req, env, ctx); } catch (e) { console.error(e); return J({ error: 'server' }, 500); }
  },
};
