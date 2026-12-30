// Starts four local copies with different simulated Cloudflare Access logins: node test/start-local.mjs <work folder>
// 8801 admin, 8802 company kund@example.com, 8803 no login, 8804 login meant for another application
import fs from 'node:fs'; import path from 'node:path'; import { spawn, spawnSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '..'), out = path.resolve(process.argv[2]);
fs.mkdirSync(out, { recursive: true });
const base = JSON.parse(fs.readFileSync(root + '/wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));
const make = (name, access) => { const f = `${out}/${name}.json`; fs.writeFileSync(f, JSON.stringify({ ...base, main: root + '/src/worker.js', vars: { ACCESS_AUD: 'local', ADMIN_EMAILS: 'admin@example.com' }, ...(access && { access: { dev: access } }) })); return f; };
const who = [['admin', { aud: 'local', identity: { email: 'Admin@example.com' } }], ['kund', { aud: 'local', identity: { email: 'kund@example.com' } }], ['ingen', null], ['fel', { aud: 'other', identity: { email: 'admin@example.com' } }]];
const cfg = who.map(([n, a]) => make(n, a));
console.log(spawnSync('npx', ['wrangler', 'd1', 'execute', base.name, '--local', '--persist-to', out + '/db', '-c', cfg[0], '--file', root + '/schema.sql'], { encoding: 'utf8' }).status === 0 ? 'database ready' : 'database failed');
fs.writeFileSync(out + '/pids', cfg.map((c, i) => spawn('npx', ['wrangler', 'dev', '-c', c, '--port', String(8801 + i), '--inspector-port', String(9301 + i), '--persist-to', out + '/db'], { detached: true, stdio: ['ignore', fs.openSync(`${out}/${who[i][0]}.log`, 'w'), 'ignore'] })).map(p => (p.unref(), p.pid)).join('\n'));
