// Semattor Warehouse: wholesaler portal. Reads Magento only, never writes to it.
import HTML from './index.html.txt';
import CSS from './app.css.txt';
import APP from './app.js.txt';

const MIN = 60e3, DAY = 864e5, SESSION = 30 * DAY;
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

const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
async function mac(env, s) {
  if (!env.PEPPER) throw new Error('PEPPER missing');
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.PEPPER), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(s)));
}
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 characters, 12 of them = 60 bits
const newCode = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => ABC[b & 31]).join('').replace(/(.{4})(?=.)/g, '$1-');
const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40);
const codeHash = (env, code) => mac(env, 'code:' + cleanCode(code));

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

/* ---------- login ---------- */
const COOKIE = '__Host-wh';
const cookie = (v, age) => `${COOKIE}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
async function who(req, env) {
  const t = (req.headers.get('cookie') || '').match(/(?:^|;\s*)__Host-wh=([0-9a-f]{64})/)?.[1];
  if (!t) return null;
  const h = await mac(env, 'session:' + t);
  const s = await env.DB.prepare('SELECT s.customer_id id, c.name, c.active FROM sessions s LEFT JOIN customers c ON c.id=s.customer_id WHERE s.token_hash=? AND s.expires>?').bind(h, Date.now()).first();
  if (!s || (s.id !== 0 && !s.active)) return null; // a blocked customer is out at once
  return { hash: h, id: s.id, admin: s.id === 0, name: s.id === 0 ? 'Semattor' : s.name };
}
async function login(req, env, body) {
  const ip = await mac(env, 'ip:' + (req.headers.get('cf-connecting-ip') || '')), now = Date.now();
  // Count first, then check, so parallel guesses can not slip past the limit.
  const a = await env.DB.prepare('INSERT INTO attempts(ip,start,n) VALUES(?1,?2,1) ON CONFLICT(ip) DO UPDATE SET n=CASE WHEN start<?3 THEN 1 ELSE n+1 END, start=CASE WHEN start<?3 THEN ?2 ELSE start END RETURNING n').bind(ip, now, now - 15 * MIN).first();
  if (a.n > 10) return J({ error: 'wait' }, 429);
  const h = await codeHash(env, body.code);
  let id = null;
  if ((await get(env, 'admin_hash'))?.v === h) id = 0;
  else id = (await env.DB.prepare('SELECT id FROM customers WHERE code_hash=? AND active=1').bind(h).first())?.id ?? null;
  if (id === null) return J({ error: 'code' }, 401);
  const t = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sessions(token_hash,customer_id,expires) VALUES(?,?,?)').bind(await mac(env, 'session:' + t), id, now + SESSION),
    env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(now),
    env.DB.prepare('DELETE FROM attempts WHERE ip=? OR start<?').bind(ip, now - DAY),
    env.DB.prepare('UPDATE customers SET last_login=? WHERE id=?').bind(now, id),
  ]);
  return J({ ok: true }, 200, { 'set-cookie': cookie(t, SESSION / 1000) });
}

async function admin(req, env, path, body, me) {
  if (path === '/api/admin/customers' && req.method === 'GET') {
    const r = await env.DB.prepare('SELECT id,name,active,created_at,last_login FROM customers ORDER BY name').all();
    const s = Object.fromEntries((await env.DB.prepare("SELECT k,v,at FROM kv WHERE k IN ('cat_err','stock_err','cat_gen','stock','top')").all()).results.map(x => [x.k, { at: x.at, v: x.k.endsWith('_err') ? x.v : undefined }]));
    return J({ customers: r.results, sync: s, live: !!env.MAGENTO_TOKEN });
  }
  if (req.method !== 'POST') return J({ error: 'method' }, 405);
  if (path === '/api/admin/customers') {
    const name = String(body.name || '').trim().slice(0, 80);
    if (!name) return J({ error: 'name' }, 400);
    const code = newCode();
    await env.DB.prepare('INSERT INTO customers(name,code_hash,created_at) VALUES(?,?,?)').bind(name, await codeHash(env, code), Date.now()).run();
    return J({ code });
  }
  if (path === '/api/admin/code') { // new admin code; every other admin session is logged out
    const code = newCode();
    await env.DB.batch([put(env, 'admin_hash', await codeHash(env, code)), env.DB.prepare('DELETE FROM sessions WHERE customer_id=0 AND token_hash<>?').bind(me.hash)]);
    return J({ code });
  }
  const m = path.match(/^\/api\/admin\/customers\/(\d+)\/(code|block|open)$/);
  if (!m) return J({ error: 'not found' }, 404);
  const id = +m[1], out = env.DB.prepare('DELETE FROM sessions WHERE customer_id=? AND customer_id<>0').bind(id);
  if (m[2] === 'code') {
    const code = newCode();
    const r = await env.DB.batch([env.DB.prepare('UPDATE customers SET code_hash=? WHERE id=?').bind(await codeHash(env, code), id), out]);
    return r[0].meta.changes ? J({ code }) : J({ error: 'not found' }, 404);
  }
  await env.DB.batch([env.DB.prepare('UPDATE customers SET active=? WHERE id=?').bind(m[2] === 'open' ? 1 : 0, id), out]);
  return J({ ok: true });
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
  if (path === '/api/login' && req.method === 'POST') return login(req, env, body);
  const me = await who(req, env);
  if (!me) return J({ error: 'login' }, 401);
  if (path === '/api/me') return J({ name: me.name, admin: me.admin });
  if (path === '/api/logout' && req.method === 'POST') {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(me.hash).run();
    return J({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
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
  if (path.startsWith('/api/admin/')) return me.admin ? admin(req, env, path, body, me) : J({ error: 'forbidden' }, 403);
  return J({ error: 'not found' }, 404);
}

export default {
  async fetch(req, env, ctx) {
    try { return await route(req, env, ctx); } catch (e) { console.error(e); return J({ error: 'server' }, 500); }
  },
};
