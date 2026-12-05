// Servidor que imita o Supabase (auth + PostgREST mínimo) e também serve o app em /app
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.argv[2]; const PORT = 5600;
const db = { accounts: new Map(), categories: new Map(), cards: new Map(), transactions: new Map(), goals: new Map(), goal_entries: new Map() };
// "--sem-objetivos" simula um Supabase em que o schema.sql novo ainda não foi rodado
if (process.argv.includes('--sem-objetivos')) { delete db.goals; delete db.goal_entries; }
// "--sem-cor" simula Supabase sem a coluna accounts.color (v1.0.4); o PostgREST recusa chave desconhecida
const SEM_COR = process.argv.includes('--sem-cor');
const UID = 'user-1'; let clock = 0; let PASSWORD = 'senha123'; let swBump = '';
const stamp = () => new Date(Date.UTC(2026, 0, 1) + (++clock) * 1000).toISOString();
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  const body = await new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); });
  const json = (code, o) => { res.writeHead(code, { ...cors, 'Content-Type': 'application/json' }); res.end(o === undefined ? '' : JSON.stringify(o)); };
  if (u.pathname.startsWith('/app')) {
    let p = path.join(ROOT, u.pathname.slice(4) || '/'); if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
    if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' });
    return res.end(path.basename(p) === 'sw.js' && swBump ? fs.readFileSync(p, 'utf8') + '\n// ' + swBump : fs.readFileSync(p));
  }
  if (u.pathname === '/auth/v1/user' && req.method === 'PUT') {
    if (req.headers.authorization !== 'Bearer tok') return json(401, { msg: 'jwt' });
    const { password } = JSON.parse(body);
    if (password === PASSWORD) return json(422, { error_code: 'same_password', msg: 'New password should be different from the old password.' });
    PASSWORD = password; return json(200, { id: UID });
  }
  if (u.pathname === '/__bump-sw' && req.method === 'POST') { swBump = String(Date.now()); return json(200, {}); }
  if (u.pathname === '/auth/v1/token') {
    const b = JSON.parse(body);
    if (b.password && b.password !== PASSWORD) return json(400, { error_description: 'Invalid login credentials' });
    return json(200, { access_token: 'tok', refresh_token: 'ref', expires_in: 3600, user: { id: UID, email: b.email || 'eu@x.com' } });
  }
  const m = u.pathname.match(/^\/rest\/v1\/(\w+)$/);
  if (m && db[m[1]]) {
    if (req.headers.authorization !== 'Bearer tok') return json(401, { message: 'jwt' });
    const t = db[m[1]];
    if (req.method === 'POST') {
      if (SEM_COR && m[1] === 'accounts' && JSON.parse(body).some((r) => 'color' in r))
        return json(400, { code: 'PGRST204', message: "Could not find the 'color' column of 'accounts' in the schema cache" });
      for (const row of JSON.parse(body)) {
        const old = t.get(row.id);
        if (old && row.updated_at < old.updated_at) continue;
        t.set(row.id, { ...row, user_id: UID, synced_at: stamp() });
      }
      return json(201);
    }
    const gt = (u.searchParams.get('synced_at') || 'gt.').slice(3);
    const rows = [...t.values()].filter((r) => r.synced_at > gt).sort((a, b) => a.synced_at.localeCompare(b.synced_at));
    return json(200, rows.slice(0, Number(u.searchParams.get('limit') || 1000)));
  }
  if (u.pathname === '/__db') return json(200, Object.fromEntries(Object.entries(db).map(([k, v]) => [k, [...v.values()]])));
  if (u.pathname === '/__inject' && req.method === 'POST') { const { table, row } = JSON.parse(body); db[table].set(row.id, { ...row, user_id: UID, synced_at: stamp() }); return json(200, {}); }
  json(404, {});
}).listen(PORT, () => console.log('ok'));
