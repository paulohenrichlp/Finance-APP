// Login e sincronização com o Supabase, usando só fetch (sem bibliotecas externas).
// Estratégia: o app grava no IndexedDB e marca o registro como _dirty. Ao sincronizar:
//  1) envia os registros alterados (upsert); o servidor só aceita se updated_at for mais novo;
//  2) baixa o que mudou no servidor desde a última vez (coluna synced_at, carimbada pelo servidor).
import { TABLES, getAll, putMany, getMeta, setMeta } from './db.js';

export const COLUMNS = {
  accounts: ['id', 'name', 'kind', 'initial_balance', 'color', 'archived', 'created_at', 'updated_at', 'deleted_at'],
  categories: ['id', 'name', 'type', 'icon', 'color', 'parent_id', 'created_at', 'updated_at', 'deleted_at'],
  cards: ['id', 'name', 'credit_limit', 'closing_day', 'due_day', 'account_id', 'color', 'archived', 'created_at', 'updated_at', 'deleted_at'],
  transactions: ['id', 'type', 'amount', 'date', 'description', 'notes', 'account_id', 'to_account_id', 'card_id',
    'invoice_month', 'category_id', 'paid', 'installment_group', 'installment_no', 'installment_total',
    'recurrence_group', 'created_at', 'updated_at', 'deleted_at'],
  goals: ['id', 'name', 'target_amount', 'deadline', 'icon', 'color', 'archived', 'created_at', 'updated_at', 'deleted_at'],
  goal_entries: ['id', 'goal_id', 'kind', 'amount', 'date', 'notes', 'transaction_id', 'created_at', 'updated_at', 'deleted_at'],
};

// Tabelas novas: se ainda não existirem no Supabase (schema.sql não foi rodado de novo),
// são puladas sem travar a sincronização das outras.
const OPTIONAL = new Set(['goals', 'goal_entries']);
const isMissingTable = (e) => e.status === 404 || /schema cache|does not exist/i.test(e.message || '');
// Colunas novas em tabelas antigas: se faltarem no Supabase, o registro sobe sem elas e continua
// marcado como pendente enquanto tiver valor nelas (sobe completo depois que o schema.sql for rodado).
const OPTIONAL_COLUMNS = { accounts: ['color'] };
const isMissingColumn = (e) => /column/i.test(e.message || '') && /schema cache|does not exist/i.test(e.message || '');

const CFG_KEY = 'financas.supabase';
const SESSION_KEY = 'financas.session';

export function getConfig() {
  try { return JSON.parse(localStorage.getItem(CFG_KEY)) || null; } catch { return null; }
}
export function setConfig(cfg) {
  if (cfg) localStorage.setItem(CFG_KEY, JSON.stringify({ url: cfg.url.replace(/\/+$/, ''), key: cfg.key.trim() }));
  else localStorage.removeItem(CFG_KEY);
}
export function getSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)) || null; } catch { return null; }
}
function setSession(s) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s)); else localStorage.removeItem(SESSION_KEY);
}

async function authRequest(path, body) {
  const cfg = getConfig();
  if (!cfg) throw new Error('Configure o Supabase primeiro');
  const res = await fetch(`${cfg.url}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error_description || data.msg || data.message || `Erro ${res.status}`);
  return data;
}

function saveTokenResponse(d) {
  setSession({
    access_token: d.access_token, refresh_token: d.refresh_token,
    expires_at: Date.now() + (d.expires_in || 3600) * 1000, user_id: d.user?.id, email: d.user?.email,
  });
}

export async function signIn(email, password) {
  saveTokenResponse(await authRequest('token?grant_type=password', { email, password }));
}

export function signOut() { setSession(null); }

// Trocar senha: confirma a senha atual entrando de novo (isso também satisfaz o "login recente"
// que o Supabase pode exigir) e depois grava a nova.
export async function changePassword(current, next) {
  const s = getSession();
  if (!s?.email) throw new Error('Não conectado');
  try { await signIn(s.email, current); } catch (e) {
    throw /invalid login/i.test(e.message) ? new Error('Senha atual incorreta') : e;
  }
  const cfg = getConfig();
  const res = await fetch(`${cfg.url}/auth/v1/user`, {
    method: 'PUT',
    headers: { apikey: cfg.key, Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: next }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = d.error_code || d.code;
    throw new Error(code === 'same_password' ? 'A nova senha precisa ser diferente da atual'
      : code === 'weak_password' ? 'Senha fraca: use uma senha mais longa, com letras e números'
      : d.msg || d.message || d.error_description || `Erro ${res.status}`);
  }
}

async function accessToken() {
  const s = getSession();
  if (!s) throw new Error('Não conectado');
  if (Date.now() < s.expires_at - 60_000) return s.access_token;
  try {
    saveTokenResponse(await authRequest('token?grant_type=refresh_token', { refresh_token: s.refresh_token }));
  } catch (e) {
    if (navigator.onLine) setSession(null); // refresh inválido: pede login de novo
    throw e;
  }
  return getSession().access_token;
}

async function rest(path, { method = 'GET', body, prefer } = {}) {
  const cfg = getConfig();
  const headers = { apikey: cfg.key, Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${cfg.url}/rest/v1/${path}`, { method, headers, body: body && JSON.stringify(body) });
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    throw Object.assign(new Error(d.message || `Erro ${res.status} em ${path}`), { status: res.status });
  }
  return res.status === 204 ? null : res.json().catch(() => null);
}

function clean(table, row) {
  const out = {};
  for (const c of COLUMNS[table]) out[c] = row[c] ?? null;
  return out;
}

// Ordem importa por causa das chaves estrangeiras.
const ORDER = ['accounts', 'categories', 'cards', 'transactions', 'goals', 'goal_entries'];

let running = null;
/** Sincroniza. Retorna { pushed, pulled } ou lança erro. onPulled(table, rows) recebe o que chegou do servidor. */
export function sync(onPulled) {
  if (running) return running;
  running = doSync(onPulled).finally(() => { running = null; });
  return running;
}

async function doSync(onPulled) {
  if (!getConfig() || !getSession()) return { skipped: true };
  if (!navigator.onLine) return { offline: true };
  let pushed = 0, pulled = 0;
  const missing = new Set();
  const guard = async (table, fn) => {
    try { await fn(); } catch (e) {
      if (OPTIONAL.has(table) && isMissingTable(e)) { missing.add(table); return; }
      throw e;
    }
  };

  // 1) Envia alterações locais
  for (const table of ORDER) await guard(table, async () => {
    const dirty = (await getAll(table)).filter((r) => r._dirty);
    for (let i = 0; i < dirty.length; i += 200) {
      const chunk = dirty.slice(i, i + 200);
      const opt = OPTIONAL_COLUMNS[table] || [];
      const send = (drop) => rest(`${table}?on_conflict=id`, {
        method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
        body: chunk.map((r) => { const c = clean(table, r); for (const k of drop) delete c[k]; return c; }),
      });
      let dropped = [];
      try { await send(missing.has(`${table}.cols`) ? opt : []); if (missing.has(`${table}.cols`)) dropped = opt; } catch (e) {
        if (!opt.length || !isMissingColumn(e)) throw e;
        missing.add(`${table}.cols`); dropped = opt;
        await send(opt);
      }
      // Só limpa a marca se o registro não mudou de novo enquanto enviávamos
      // (e se nenhum valor ficou para trás por falta de coluna no Supabase)
      const now = new Map((await getAll(table)).map((r) => [r.id, r]));
      const toClear = chunk.filter((r) => now.get(r.id)?.updated_at === r.updated_at && !dropped.some((k) => r[k] != null))
        .map((r) => ({ ...now.get(r.id), _dirty: 0 }));
      await putMany(table, toClear);
      pushed += chunk.length;
    }
  });

  // 2) Baixa alterações do servidor
  for (const table of ORDER) await guard(table, async () => {
    if (missing.has(table)) return;
    let since = (await getMeta(`pulled.${table}`)) || '1970-01-01T00:00:00Z';
    for (;;) {
      const rows = await rest(`${table}?select=*,synced_at&synced_at=gt.${encodeURIComponent(since)}&order=synced_at.asc&limit=1000`);
      if (!rows?.length) break;
      const local = new Map((await getAll(table)).map((r) => [r.id, r]));
      const accept = [];
      for (const r of rows) {
        const l = local.get(r.id);
        // Vale a alteração mais recente
        if (!l || !l._dirty || (r.updated_at || '') >= (l.updated_at || '')) {
          const { user_id, synced_at, ...rest } = r;
          // Campos que o servidor ainda não tem (coluna nova) ficam com o valor local;
          // se havia valor local nelas, o registro continua pendente para subir depois.
          const absent = (OPTIONAL_COLUMNS[table] || []).filter((k) => !(k in r) && l?.[k] != null);
          accept.push({ ...(absent.length ? l : {}), ...rest, _dirty: absent.length && l._dirty ? 1 : 0 });
        }
      }
      await putMany(table, accept);
      if (accept.length) onPulled?.(table, accept);
      pulled += accept.length;
      since = rows[rows.length - 1].synced_at;
      await setMeta(`pulled.${table}`, since);
      if (rows.length < 1000) break;
    }
  });
  await setMeta('lastSync', new Date().toISOString());
  return { pushed, pulled, missing: [...missing] };
}

/** Marca tudo como pendente de envio (usado ao conectar pela 1ª vez com dados já criados offline). */
export async function markAllDirty() {
  for (const t of TABLES) {
    const rows = await getAll(t);
    await putMany(t, rows.map((r) => ({ ...r, _dirty: 1 })));
  }
}
