import * as C from './core.js';
import * as DB from './db.js';
import * as Sync from './sync.js';

const VERSION = '1.0.12';
const S = { accounts: [], categories: [], cards: [], transactions: [], goals: [], goal_entries: [] };
// hide: valores ocultos (olho). Fica salvo: o app reabre do jeito que foi deixado.
const HIDE_KEY = 'financas.hideValues';
const readHide = () => { try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; } };
const ui = { month: C.monthOf(C.todayStr()), txFilter: 'all', search: '', reportType: 'expense', hide: readHide() };

// ---------- utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// brl = valor exibido na tela (respeita o olho); campos de digitação usam C.formatBRL direto.
const brl = (c, o) => (ui.hide ? 'R$ ••••' : C.formatBRL(c, o));
const EYE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-2.9 3.8M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="M2 2l20 20"/></svg>';
const eyeBtn = () => `<button class="eye-btn" data-action="toggle-hide" aria-pressed="${ui.hide}" aria-label="${ui.hide ? 'Mostrar valores' : 'Ocultar valores'}">${ui.hide ? EYE_OFF : EYE}</button>`;
const today = () => C.todayStr();
const nowIso = () => new Date().toISOString();
const live = (arr) => arr.filter((r) => !r.deleted_at);
const byId = (table, id) => S[table].find((r) => r.id === id);
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g,
  (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
function dayLabel(d) {
  const { y, m, d: dd } = C.parseYmd(d);
  const s = new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  if (d === today()) return 'Hoje, ' + s.split(', ')[1];
  return cap(s);
}
const shortDate = (d) => d.split('-').reverse().slice(0, 2).join('/');

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}

function catOf(id) { return byId('categories', id) || { name: 'Sem categoria', icon: '❔', color: '#9aa0a6' }; }
function accName(id) { return byId('accounts', id)?.name || '—'; }
function cardName(id) { return byId('cards', id)?.name || '—'; }
const activeAccounts = () => live(S.accounts).filter((a) => !a.archived).sort((a, b) => a.name.localeCompare(b.name));
const activeCards = () => live(S.cards).filter((c) => !c.archived).sort((a, b) => a.name.localeCompare(b.name));
const cats = (type) => live(S.categories).filter((c) => c.type === type).sort((a, b) => a.name.localeCompare(b.name));

// ---------- objetivos (auxiliares) ----------
const goalProg = (g) => C.goalProgress(g, S.goal_entries, S.transactions, today());
// prazo mais próximo primeiro; sem prazo no fim (C.sortGoals)
const activeGoals = () => C.sortGoals(live(S.goals).filter((g) => !g.archived));
const fullDate = (d) => d.split('-').reverse().join('/');
function goalRow(g) {
  const p = goalProg(g), color = g.color || '#0f766e';
  return `<li data-action="go" data-href="#/objetivo/${g.id}">
    <div class="ico" style="background:${esc(color)}22">${esc(g.icon || '🎯')}</div>
    <div class="grow"><div class="spread"><span class="t">${esc(g.name)}</span><span class="small ${p.done ? 'income' : 'muted'}">${p.done ? 'Concluído' : p.pct + '%'}</span></div>
      <div class="bar"><i style="width:${p.pct}%;background:${esc(color)}"></i></div>
      <div class="small muted">${brl(p.saved)} de ${brl(p.target)}</div></div></li>`;
}
/** Categoria "Objetivos" do tipo pedido; cria na primeira vez. */
async function goalCategory(type) {
  const found = cats(type).find((c) => c.name === 'Objetivos');
  if (found) return found.id;
  const id = uuid();
  await save('categories', [{ id, type, name: 'Objetivos', icon: '🎯', color: '#0f766e', parent_id: null }]);
  return id;
}

// ---------- persistência ----------
// writes/inflight evitam que um loadAll (ex.: depois da sincronização) traga uma foto antiga
// do banco e apague da tela algo salvo enquanto ele lia.
let writes = 0, inflight = 0;
async function loadAll() {
  for (;;) {
    while (inflight) await new Promise((r) => setTimeout(r, 20));
    const before = writes, snap = {};
    for (const t of DB.TABLES) snap[t] = await DB.getAll(t);
    if (before === writes && !inflight) { Object.assign(S, snap); return; }
  }
}

async function save(table, rows) {
  writes++; inflight++;
  try {
    const ts = nowIso();
    rows = rows.map((r) => ({ created_at: ts, ...r, updated_at: ts, _dirty: 1 }));
    await DB.putMany(table, rows);
    const map = new Map(S[table].map((r) => [r.id, r]));
    for (const r of rows) map.set(r.id, r);
    S[table] = [...map.values()];
  } finally { inflight--; }
  scheduleSync();
  render();
}
const softDelete = (table, rows) => save(table, rows.map((r) => ({ ...r, deleted_at: nowIso() })));

async function seedDefaults() {
  if (!live(S.categories).length) {
    await save('categories', C.DEFAULT_CATEGORIES.map(([type, name, icon, color]) => ({ id: uuid(), type, name, icon, color, parent_id: null })));
  }
  if (!live(S.accounts).length) {
    await save('accounts', [
      { id: uuid(), name: 'Conta corrente', kind: 'corrente', initial_balance: 0, archived: false },
      { id: uuid(), name: 'Carteira', kind: 'dinheiro', initial_balance: 0, archived: false },
    ]);
  }
}

// ---------- sincronização ----------
let syncTimer;
function scheduleSync() { clearTimeout(syncTimer); syncTimer = setTimeout(() => runSync(), 1500); updateDot(); }

function updateDot(state) {
  const dot = $('#sync-dot');
  if (!Sync.getConfig() || !Sync.getSession()) { dot.className = 'sync-dot'; dot.title = 'Sem nuvem (dados só neste aparelho)'; return; }
  const dirty = DB.TABLES.some((t) => S[t].some((r) => r._dirty));
  dot.className = 'sync-dot ' + (state === 'err' ? 'err' : dirty ? 'pending' : 'ok');
  dot.title = state === 'err' ? 'Erro ao sincronizar' : dirty ? 'Alterações a enviar' : 'Sincronizado';
}

async function runSync({ manual = false } = {}) {
  try {
    const r = await Sync.sync();
    if (r?.pulled || r?.pushed) await loadAll();
    updateDot();
    if (r?.pulled) render();
    // tabela nova ausente no Supabase só importa se há algo dela esperando para subir
    const blocked = r?.missing?.some((t) => (S[t.replace(/\.cols$/, '')] || []).some((x) => x._dirty));
    if (manual) toast(r.offline ? 'Sem internet: os dados ficam salvos aqui' : r.skipped ? 'Nuvem não configurada'
      : blocked ? 'Algumas novidades ainda não sincronizam: rode o schema.sql novo no Supabase'
      : `Sincronizado (${r.pushed} enviados, ${r.pulled} recebidos)`);
    return r;
  } catch (e) {
    updateDot('err');
    if (manual) toast('Erro: ' + e.message);
    if (!Sync.getSession()) render();
  }
}

// ---------- troca de usuário ----------
// Dono dos dados deste aparelho: ao entrar com outro usuário, nada do anterior pode aparecer nem subir.
const OWNER_KEY = 'financas.owner';
async function wipeDevice() {
  await DB.clearAll();
  for (const k of ['financas.onboarded', 'financas.lastSource', 'financas.lastGoalSource', HIDE_KEY, ORDER_KEY, OWNER_KEY]) {
    try { localStorage.removeItem(k); } catch {}
  }
  Object.assign(ui, { month: C.monthOf(today()), txFilter: 'all', search: '', reportType: 'expense', hide: false });
  await loadAll();
}
const pendingCount = () => DB.TABLES.reduce((n, t) => n + S[t].filter((x) => x._dirty).length, 0);

// ---------- folha inferior (modal) ----------
function openSheet(title, html, mount) {
  const sh = $('#sheet');
  sh.innerHTML = `<div class="grab"></div><div class="sheet-head"><h3>${esc(title)}</h3>
    <button class="icon-btn" data-action="close-sheet" aria-label="Fechar">✕</button></div>${html}`;
  sh.hidden = false; $('#sheet-backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  mount?.(sh);
}
function closeSheet() {
  const wasOpen = !$('#sheet').hidden;
  document.activeElement?.blur?.(); // fecha o teclado antes de esconder a folha
  $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true; $('#sheet').innerHTML = '';
  document.body.style.overflow = '';
  if (wasOpen) settleViewport();
}
// iPhone (app instalado): depois que o teclado fecha, a tela às vezes fica deslocada e a barra de baixo
// "sobe". Rolar de novo para uma posição válida faz o Safari reposicionar as barras fixas.
function settleViewport() {
  setTimeout(() => {
    const y = window.scrollY, max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo(0, Math.min(y, max) + 1); window.scrollTo(0, Math.min(y, max));
  }, 80);
}
document.addEventListener('focusout', (e) => {
  if (!e.target.matches?.('input, textarea, select')) return;
  setTimeout(() => { if (!document.activeElement?.matches?.('input, textarea, select') && $('#sheet').hidden) settleViewport(); }, 120);
});

// Campo de valor: digita só números, o app desloca os centavos (como na maquininha).
function bindAmount(input, onChange) {
  const set = (c) => { input.value = C.formatBRL(c); input.dataset.cents = c; onChange?.(c); };
  input.addEventListener('input', () => {
    const digits = input.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 11);
    set(Number(digits || 0));
  });
  input.addEventListener('focus', () => setTimeout(() => input.setSelectionRange(input.value.length, input.value.length)));
  set(Number(input.dataset.cents || 0));
}
const centsOf = (input) => Number(input.dataset.cents || 0);

// ---------- gráficos (SVG) ----------
function donut(items, size = 130) {
  const total = items.reduce((s, i) => s + i.value, 0);
  const r = 48, circ = 2 * Math.PI * r;
  let off = 0;
  const arcs = total ? items.map((i) => {
    const len = (i.value / total) * circ;
    const a = `<circle r="${r}" cx="60" cy="60" fill="none" stroke="${esc(i.color)}" stroke-width="18"
      stroke-dasharray="${len} ${circ - len}" stroke-dashoffset="${-off}"/>`;
    off += len; return a;
  }).join('') : `<circle r="${r}" cx="60" cy="60" fill="none" stroke="var(--line)" stroke-width="18"/>`;
  return `<svg width="${size}" height="${size}" viewBox="0 0 120 120" role="img" aria-label="Gráfico por categoria">
    <g transform="rotate(-90 60 60)">${arcs}</g></svg>`;
}

function bars(evo) {
  const w = 320, h = 150, pad = 18, n = evo.length;
  const max = Math.max(1, ...evo.flatMap((e) => [e.income, e.expense]));
  const slot = (w - 10) / n, bw = Math.min(16, slot / 3);
  const body = evo.map((e, i) => {
    const x = 5 + i * slot + slot / 2;
    const hi = (e.income / max) * (h - pad - 6), he = (e.expense / max) * (h - pad - 6);
    const [y, m] = e.ym.split('-');
    const lbl = new Date(Date.UTC(+y, +m - 1, 1)).toLocaleDateString('pt-BR', { month: 'short', timeZone: 'UTC' }).replace('.', '');
    return `<rect x="${x - bw - 1}" y="${h - pad - hi}" width="${bw}" height="${hi}" rx="3" fill="var(--income)"><title>Receitas ${brl(e.income)}</title></rect>
      <rect x="${x + 1}" y="${h - pad - he}" width="${bw}" height="${he}" rx="3" fill="var(--expense)"><title>Despesas ${brl(e.expense)}</title></rect>
      <text x="${x}" y="${h - 4}" text-anchor="middle">${lbl}</text>`;
  }).join('');
  return `<svg class="bars" viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Evolução mensal">
    <line x1="0" x2="${w}" y1="${h - pad}" y2="${h - pad}" stroke="var(--line)"/>${body}</svg>
    <div class="row small muted" style="justify-content:center;gap:14px;margin-top:4px">
      <span><span class="income">■</span> Receitas</span><span><span class="expense">■</span> Despesas</span></div>`;
}

function categoryBreakdown(ym, type, limit = 99) {
  const rows = C.byCategory(S.transactions, ym, type, S.cards);
  const total = rows.reduce((s, r) => s + r.total, 0);
  const items = rows.map((r) => { const c = catOf(r.category_id); return { ...r, name: c.name, icon: c.icon, color: c.color || '#9aa0a6', value: r.total }; });
  let shown = items.slice(0, limit);
  if (items.length > limit) {
    const rest = items.slice(limit).reduce((s, i) => s + i.value, 0);
    shown = [...shown, { name: 'Outras', icon: '…', color: '#9aa0a6', value: rest, total: rest }];
  }
  return { total, items: shown };
}

// ---------- telas ----------
const monthNav = () => `<div class="month-nav">
  <button data-action="month" data-d="-1" aria-label="Mês anterior">‹</button>
  <strong>${cap(monthLabel(ui.month))}</strong>
  <button data-action="month" data-d="1" aria-label="Próximo mês">›</button></div>`;

// accId: na tela de uma conta, transferências mostram + (entrou) ou − (saiu) para essa conta.
function txRow(tx, accId) {
  const c = catOf(tx.category_id);
  let icon = c.icon, color = c.color, title = tx.description || c.name, sub = c.name, amt = '', cls = '';
  if (tx.type === 'transfer') {
    icon = '🔁'; color = '#0f766e'; title = tx.description || 'Transferência';
    sub = `${accName(tx.account_id)} → ${accName(tx.to_account_id)}`; amt = brl(tx.amount);
    if (typeof accId === 'string') {
      const inn = tx.to_account_id === accId;
      amt = (inn ? '+' : '-') + brl(tx.amount); cls = inn ? 'income' : 'expense';
    }
  } else if (tx.type === 'card_payment') {
    icon = '💳'; color = '#0f766e'; title = tx.description || 'Pagamento de fatura';
    sub = `${cardName(tx.card_id)} · ${accName(tx.account_id)}`; amt = '-' + brl(tx.amount); cls = 'expense';
  } else {
    sub += ' · ' + (tx.card_id ? '💳 ' + cardName(tx.card_id) : accName(tx.account_id));
    const neg = tx.type === 'expense';
    amt = (neg ? '-' : '+') + brl(tx.amount); cls = neg ? 'expense' : 'income';
  }
  const parc = tx.installment_total > 1 ? ` <span class="badge">${tx.installment_no}/${tx.installment_total}</span>` : '';
  const pend = !tx.paid && !tx.card_id ? ' <span class="badge pend">pendente</span>' : '';
  const est = tx.card_id && tx.type === 'income' ? ' <span class="badge">estorno</span>' : '';
  return `<li data-action="edit-tx" data-id="${tx.id}">
    <div class="ico" style="background:${esc(color)}22">${esc(icon)}</div>
    <div class="grow"><div class="t">${esc(title)}${est}${parc}${pend}</div><div class="small muted t">${esc(sub)}</div></div>
    <div class="amt ${cls}">${amt}</div></li>`;
}

// ---------- início: painéis (a ordem é configurável em Ajustes) ----------
const HOME_PANELS = { contas: 'Contas', objetivos: 'Objetivos', faturas: 'Faturas do mês', pendentes: 'Próximas contas', categorias: 'Despesas por categoria' };
const ORDER_KEY = 'financas.homeOrder';
function homeOrder() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(ORDER_KEY)) || []; } catch {}
  const keys = Object.keys(HOME_PANELS);
  return [...saved.filter((k) => keys.includes(k)), ...keys.filter((k) => !saved.includes(k))];
}
const accIcon = (a) => `<div class="ico" style="background:${a.color ? esc(a.color) + '33' : 'var(--accent-soft)'}">${a.kind === 'dinheiro' ? '💵' : a.kind === 'poupanca' ? '🐷' : '🏦'}</div>`;

function renderHome() {
  const ym = ui.month, cur = C.monthOf(today()), mon = monthLabel(ym).split(' ')[0];
  const accs = activeAccounts();
  const balances = accs.map((a) => ({ a, bal: C.accountBalance(a, S.transactions) }));
  const proj = C.projectedBalance({ accounts: accs, cards: activeCards(), transactions: live(S.transactions), endDate: C.monthEnd(ym), today: today() });
  const mt = C.monthTotals(S.transactions, ym, S.cards);
  const showProj = ym >= cur;
  const parts = [proj.toReceive && `a receber +${brl(proj.toReceive)}`, proj.toPay && `contas −${brl(proj.toPay)}`, proj.invoices && `faturas −${brl(proj.invoices)}`].filter(Boolean);

  const panel = {
    contas: () => `<div class="card"><h2>Contas</h2>
      <ul class="list">${balances.map(({ a, bal }) => `<li data-action="go" data-href="#/conta/${a.id}">${accIcon(a)}
        <div class="grow t">${esc(a.name)}</div><div class="amt ${bal < 0 ? 'expense' : ''}">${brl(bal)}</div></li>`).join('') || '<li class="muted">Nenhuma conta. Crie em Ajustes ⚙️</li>'}</ul></div>`,
    objetivos: () => {
      const goals = activeGoals();
      return `<div class="card"><h2>Objetivos ${goals.length ? '<a class="small" href="#/objetivos" style="color:var(--accent)">Ver todos</a>' : '<button class="btn ghost sm" data-action="new-goal">+ Objetivo</button>'}</h2>
        ${goals.length ? `<ul class="list">${goals.map(goalRow).join('')}</ul>` : '<div class="empty" style="padding:8px 0">Defina uma meta de valor e acompanhe quanto já guardou.</div>'}</div>`;
    },
    faturas: () => {
      const rows = activeCards().map((c) => { const inv = C.invoiceDueIn(c, ym); return inv && { c, inv: C.invoiceSummary(c, inv, S.transactions, today()) }; }).filter(Boolean);
      if (!rows.length) return '';
      return `<div class="card"><h2>Faturas que vencem em ${mon}</h2><ul class="list">${rows.map(({ c, inv }) => `<li data-action="go" data-href="#/fatura/${c.id}/${inv.ym}">
        <div class="ico" style="background:${esc(c.color || '#6b5bd6')}22">💳</div>
        <div class="grow"><div class="t">${esc(c.name)} <span class="badge ${inv.status === 'atrasada' ? 'pend' : ''}">${inv.status}</span></div>
          <div class="small muted">Fecha ${shortDate(inv.closing)} · vence ${shortDate(inv.due)}</div></div>
        <div class="amt ${inv.status === 'paga' ? '' : 'expense'}">${brl(inv.status === 'paga' ? inv.total : inv.remaining)}</div></li>`).join('')}</ul></div>`;
    },
    pendentes: () => {
      const end = C.monthEnd(ym);
      const pend = live(S.transactions).filter((t) => !t.paid && !t.card_id && t.type !== 'transfer' && t.date <= end
        && (C.monthOf(t.date) === ym || (t.date < today() && ym >= cur))).sort((a, b) => a.date.localeCompare(b.date));
      if (!pend.length) return '';
      return `<div class="card"><h2>Próximas contas</h2><ul class="list">${pend.slice(0, 8).map((t) => `<li data-action="edit-tx" data-id="${t.id}">
        <div class="grow"><div class="t">${esc(t.description || catOf(t.category_id).name)}</div>
        <div class="small ${t.date < today() ? 'expense' : 'muted'}">${t.date < today() ? 'Venceu ' : 'Vence '}${shortDate(t.date)}</div></div>
        <div class="amt ${t.type === 'income' ? 'income' : 'expense'}">${brl(t.amount)}</div>
        <button class="btn sm" data-action="mark-paid" data-id="${t.id}">${t.type === 'income' ? 'Recebi' : 'Paguei'}</button></li>`).join('')}
        ${pend.length > 8 ? `<li class="muted small" style="cursor:default">e mais ${pend.length - 8}…</li>` : ''}</ul></div>`;
    },
    categorias: () => {
      const br = categoryBreakdown(ym, 'expense', 5);
      return `<div class="card"><h2>Despesas por categoria <a class="small" href="#/relatorios" style="color:var(--accent)">Ver relatório</a></h2>
        ${br.total ? `<div class="donut-wrap">${donut(br.items)}<div class="legend">${br.items.map((i) => `<div><i style="background:${esc(i.color)}"></i>
          <span class="n">${esc(i.name)}</span><span>${Math.round((i.value / br.total) * 100)}%</span></div>`).join('')}</div></div>`
          : `<div class="empty">Sem despesas em ${mon}.</div>`}</div>`;
    },
  };

  return `
  <div class="card">
    <h2>Saldo atual ${eyeBtn()}</h2>
    <div class="big ${proj.current < 0 ? 'expense' : ''}" id="saldo-atual">${brl(proj.current)}</div>
    ${showProj ? `<div class="forecast">
      <div class="spread"><span class="small muted">Previsto no fim de ${mon}</span><strong class="${proj.predicted < 0 ? 'expense' : ''}" id="saldo-previsto">${brl(proj.predicted)}</strong></div>
      ${parts.length ? `<div class="small muted">${parts.join(' · ')}</div>` : '<div class="small muted">Nada pendente até lá</div>'}</div>` : ''}
    <div class="grid2" style="margin-top:12px">
      <button class="stat tap" data-action="home-list" data-k="income"><div class="small muted">Receitas em ${mon}</div><div class="v income">${brl(mt.income)}</div></button>
      <button class="stat tap" data-action="home-list" data-k="expense"><div class="small muted">Despesas em ${mon}</div><div class="v expense">${brl(mt.expense)}</div></button>
    </div>
  </div>
  ${homeOrder().map((k) => panel[k]()).join('\n')}`;
}

function renderTransactions() {
  const q = ui.search.trim().toLowerCase();
  // compra no cartão aparece no mês em que a fatura vence (C.txMonth)
  let txs = live(S.transactions).filter((t) => C.txMonth(t, S.cards) === ui.month);
  const f = ui.txFilter;
  if (f === 'income') txs = txs.filter((t) => t.type === 'income' && !t.card_id); // estorno fica só no cartão
  if (f === 'expense') txs = txs.filter((t) => t.type === 'expense'); // pagamento de fatura fica fora: as compras já são a despesa
  if (f === 'card') txs = txs.filter((t) => t.card_id && t.type !== 'card_payment');
  if (f === 'transfer') txs = txs.filter((t) => t.type === 'transfer');
  if (f === 'pending') txs = txs.filter((t) => !t.paid && !t.card_id);
  if (q) txs = txs.filter((t) => [t.description, t.notes, catOf(t.category_id).name, accName(t.account_id), cardName(t.card_id)]
    .some((s) => String(s || '').toLowerCase().includes(q)));
  txs.sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || '').localeCompare(a.created_at || ''));
  const mt = C.monthTotals(S.transactions, ui.month, S.cards);
  const chip = (k, l) => `<button class="chip ${ui.txFilter === k ? 'on' : ''}" data-action="tx-filter" data-k="${k}">${l}</button>`;

  return `${monthNav()}
  <div class="card"><div class="grid2">
    <div class="stat"><div class="small muted">Receitas</div><div class="v income">${brl(mt.income)}</div></div>
    <div class="stat"><div class="small muted">Despesas</div><div class="v expense">${brl(mt.expense)}</div></div></div>
    <div class="spread" style="margin-top:8px"><span class="muted small">Resultado do mês</span><strong class="${mt.result < 0 ? 'expense' : 'income'}">${brl(mt.result, { sign: true })}</strong></div>
  </div>
  <input class="search" id="tx-search" type="search" placeholder="Buscar descrição, categoria, conta…" value="${esc(ui.search)}">
  <div class="chips" style="margin-bottom:6px">${chip('all', 'Todos')}${chip('expense', 'Despesas')}${chip('income', 'Receitas')}${chip('card', 'Cartão')}${chip('transfer', 'Transferências')}${chip('pending', 'Pendentes')}</div>
  <div id="tx-groups">${txs.length ? dayGroups(txs) : `<div class="empty">Nenhum lançamento${q || f !== 'all' ? ' com esse filtro' : ' neste mês'}.</div>`}</div>`;
}

// Lista separada por dia (Lançamentos e fatura): cabeçalho com a data e o saldo do dia. txs já ordenados.
function dayGroups(txs) {
  const groups = new Map();
  for (const t of txs) { if (!groups.has(t.date)) groups.set(t.date, []); groups.get(t.date).push(t); }
  return [...groups].map(([d, list]) => {
    const net = list.reduce((s, t) => s + (t.type === 'income' ? t.amount : t.type === 'transfer' ? 0 : -t.amount), 0);
    return `<div class="day-h"><span>${dayLabel(d)}</span><span>${brl(net, { sign: true })}</span></div>
      <div class="card" style="padding:2px 12px"><ul class="list">${list.map(txRow).join('')}</ul></div>`;
  }).join('');
}

function renderCards() {
  const cards = activeCards();
  return `${cards.map((c) => {
    const used = C.cardLimitUsed(c, S.transactions);
    const pct = c.credit_limit ? Math.min(100, Math.round((used / c.credit_limit) * 100)) : 0;
    const inv = C.invoiceSummary(c, C.invoiceMonthFor(c, today()), S.transactions);
    const prev = C.invoiceSummary(c, C.addMonthsYm(inv.ym, -1), S.transactions);
    return `<div class="card">
      <h2><span style="color:var(--text)">💳 ${esc(c.name)}</span><button class="btn ghost sm" data-action="edit-card" data-id="${c.id}">Editar</button></h2>
      <div class="spread small"><span class="muted">Limite usado</span><span>${brl(used)} de ${brl(c.credit_limit || 0)}</span></div>
      <div class="bar"><i style="width:${pct}%;${pct > 85 ? 'background:var(--expense)' : ''}"></i></div>
      <div class="spread small"><span class="muted">Disponível</span><strong>${brl((c.credit_limit || 0) - used)}</strong></div>
      <ul class="list" style="margin-top:8px">
        ${prev.total > 0 && prev.status !== 'paga' ? `<li data-action="go" data-href="#/fatura/${c.id}/${prev.ym}">
          <div class="grow"><div>Fatura de ${monthLabel(prev.ym).split(' ')[0]} <span class="badge pend">${prev.status}</span></div>
          <div class="small muted">Vence ${shortDate(prev.due)}</div></div><div class="amt expense">${brl(prev.remaining)}</div></li>` : ''}
        <li data-action="go" data-href="#/fatura/${c.id}/${inv.ym}">
          <div class="grow"><div>Fatura atual <span class="badge">${inv.status}</span></div>
          <div class="small muted">Fecha ${shortDate(inv.closing)} · vence ${shortDate(inv.due)}</div></div>
          <div class="amt expense">${brl(inv.total)}</div></li>
      </ul></div>`;
  }).join('') || '<div class="empty">Nenhum cartão cadastrado.</div>'}
  <button class="btn block" data-action="new-card">+ Novo cartão</button>`;
}

function renderInvoice(cardId, ym) {
  const c = byId('cards', cardId);
  if (!c) return '<div class="empty">Cartão não encontrado.</div>';
  ym = ym || C.invoiceMonthFor(c, today());
  const inv = C.invoiceSummary(c, ym, S.transactions);
  const items = inv.items.sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || '').localeCompare(a.created_at || ''));
  const pays = live(S.transactions).filter((t) => t.type === 'card_payment' && t.card_id === c.id && t.invoice_month === ym);
  return `<div class="month-nav">
    <button data-action="go" data-href="#/fatura/${c.id}/${C.addMonthsYm(ym, -1)}" aria-label="Fatura anterior">‹</button>
    <strong>${esc(c.name)} · ${cap(monthLabel(ym))}</strong>
    <button data-action="go" data-href="#/fatura/${c.id}/${C.addMonthsYm(ym, 1)}" aria-label="Próxima fatura">›</button></div>
  <div class="card">
    <div class="spread"><span class="badge ${inv.status === 'atrasada' ? 'pend' : ''}">${inv.status}</span><span class="small muted">Fecha ${shortDate(inv.closing)} · vence ${shortDate(inv.due)}</span></div>
    <div class="big" style="margin:8px 0">${brl(inv.total)}</div>
    ${inv.paid ? `<div class="small muted">Pago: ${brl(inv.paid)} · Restante: ${brl(inv.remaining)}</div>` : ''}
    ${inv.remaining > 0 ? `<button class="btn block" style="margin-top:10px" data-action="pay-invoice" data-card="${c.id}" data-ym="${ym}">Pagar fatura</button>` : ''}
  </div>
  ${pays.length ? `<div class="card" style="padding:2px 12px"><ul class="list">${pays.map(txRow).join('')}</ul></div>` : ''}
  ${dayGroups(items) || '<div class="card" style="padding:2px 12px"><ul class="list"><li class="muted">Nenhuma compra nesta fatura.</li></ul></div>'}
  <button class="btn ghost block" style="margin-bottom:10px" data-action="new-refund" data-card="${c.id}" data-ym="${ym}">↩︎ Lançar estorno</button>
  <a href="#/cartoes" class="btn ghost block">‹ Voltar aos cartões</a>`;
}

function renderAccount(id) {
  const a = live(S.accounts).find((x) => x.id === id);
  if (!a) return '<div class="empty">Conta não encontrada.</div><a href="#/inicio" class="btn ghost block">‹ Início</a>';
  const bal = C.accountBalance(a, S.transactions);
  const txs = live(S.transactions).filter((t) => C.monthOf(t.date) === ui.month && !(t.card_id && t.type !== 'card_payment')
    && (t.account_id === a.id || t.to_account_id === a.id))
    .sort((x, y) => y.date.localeCompare(x.date) || (y.created_at || '').localeCompare(x.created_at || ''));
  let inc = 0, out = 0;
  for (const t of txs) { const e = C.effectOnAccount({ ...t, paid: true }, a.id); if (e > 0) inc += e; else out -= e; }
  const groups = new Map();
  for (const t of txs) { if (!groups.has(t.date)) groups.set(t.date, []); groups.get(t.date).push(t); }
  return `<div class="card">
    <h2><span class="row" style="color:var(--text);gap:8px">${accIcon(a)} ${esc(a.name)}</span>
      <span class="row" style="gap:4px">${eyeBtn()}<button class="btn ghost sm" data-action="edit-account" data-id="${a.id}">Editar</button></span></h2>
    <div class="small muted">Saldo atual</div>
    <div class="big ${bal < 0 ? 'expense' : ''}">${brl(bal)}</div>
  </div>
  ${monthNav()}
  <div class="card"><div class="grid2">
    <div class="stat"><div class="small muted">Entradas</div><div class="v income">${brl(inc)}</div></div>
    <div class="stat"><div class="small muted">Saídas</div><div class="v expense">${brl(out)}</div></div></div></div>
  <div id="acc-groups">${groups.size ? [...groups].map(([d, list]) => `<div class="day-h"><span>${dayLabel(d)}</span></div>
    <div class="card" style="padding:2px 12px"><ul class="list">${list.map((t) => txRow(t, a.id)).join('')}</ul></div>`).join('')
    : '<div class="empty">Nenhum lançamento nesta conta neste mês.</div>'}</div>
  <a href="#/inicio" class="btn ghost block">‹ Início</a>`;
}

function renderGoals() {
  const goals = activeGoals();
  const archived = live(S.goals).filter((g) => g.archived).sort((a, b) => a.name.localeCompare(b.name));
  const sum = C.goalsSummary(goals, S.goal_entries, S.transactions, today());
  const resumo = goals.length ? `<div class="card" id="goals-summary"><h2>Total dos objetivos ${eyeBtn()}</h2>
    <div class="grid2">
      <div class="stat"><div class="small muted">Já guardado</div><div class="v income" id="gs-saved">${brl(sum.saved)}</div></div>
      <div class="stat"><div class="small muted">Soma das metas</div><div class="v" id="gs-target">${brl(sum.target)}</div></div></div>
    <div class="bar" style="margin-top:10px"><i style="width:${sum.pct}%;background:var(--accent)"></i></div>
    <div class="spread small muted" style="margin-top:4px"><span>${sum.pct}% das metas</span><span>Faltam ${brl(sum.remaining)}</span></div></div>` : '';
  return `${resumo}<div class="card"><h2>Seus objetivos ${goals.length ? '' : eyeBtn()}</h2>
    ${goals.length ? `<ul class="list">${goals.map(goalRow).join('')}</ul>` : '<div class="empty">Nenhum objetivo ainda.</div>'}</div>
  ${archived.length ? `<div class="card"><h2>Arquivados</h2><ul class="list">${archived.map(goalRow).join('')}</ul></div>` : ''}
  <button class="btn block" data-action="new-goal">+ Novo objetivo</button>`;
}

function renderGoal(id) {
  const g = live(S.goals).find((x) => x.id === id);
  if (!g) return '<div class="empty">Objetivo não encontrado.</div><a href="#/objetivos" class="btn ghost block">‹ Objetivos</a>';
  const p = goalProg(g), color = g.color || '#0f766e';
  const hist = C.goalHistory(g, S.goal_entries, S.transactions);
  let status;
  if (p.done) status = '<span class="income">🎉 Meta alcançada!</span>';
  else if (p.late) status = `<span class="expense">Prazo vencido em ${fullDate(g.deadline)}</span> · faltam ${brl(p.remaining)}`;
  else if (g.deadline) status = `Até ${fullDate(g.deadline)}: guarde <strong>${brl(p.perMonth)}</strong> por mês (${p.monthsLeft} ${p.monthsLeft === 1 ? 'mês' : 'meses'})`;
  else status = `Faltam ${brl(p.remaining)}`;
  const histRow = (e) => {
    const tx = e.transaction_id ? byId('transactions', e.transaction_id) : null;
    const dep = e.kind === 'deposit';
    const via = tx ? `${dep ? 'Da conta' : 'Para a conta'} ${esc(accName(tx.account_id))}` : dep ? 'Dinheiro de fora' : 'Fora das contas';
    return `<li data-action="edit-goal-entry" data-id="${e.id}">
      <div class="ico" style="background:${esc(color)}22">${dep ? '⬆️' : '⬇️'}</div>
      <div class="grow"><div class="t">${dep ? 'Guardado' : 'Retirado'}${e.notes ? ' · ' + esc(e.notes) : ''}</div>
        <div class="small muted t">${fullDate(e.date)} · ${via}</div></div>
      <div class="amt ${dep ? 'income' : 'expense'}">${dep ? '+' : '-'}${brl(Math.abs(e.value))}</div></li>`;
  };
  return `<div class="card">
    <h2><span style="color:var(--text)">${esc(g.icon || '🎯')} ${esc(g.name)}</span><span class="row" style="gap:4px">${eyeBtn()}<button class="btn ghost sm" data-action="edit-goal" data-id="${g.id}">Editar</button></span></h2>
    <div class="big">${brl(p.saved)}</div>
    <div class="spread small muted" style="margin-top:4px"><span>de ${brl(p.target)}</span><span>${p.pct}%</span></div>
    <div class="bar" style="height:10px"><i style="width:${p.pct}%;background:${esc(color)}"></i></div>
    <p class="small" style="margin:8px 0 0">${status}</p>
    <div class="grid2" style="margin-top:12px">
      <button class="btn" data-action="goal-move" data-id="${g.id}" data-k="deposit">Guardar</button>
      <button class="btn ghost" data-action="goal-move" data-id="${g.id}" data-k="withdraw" ${p.saved > 0 ? '' : 'disabled'}>Retirar</button></div>
  </div>
  <div class="card" style="padding:2px 12px"><ul class="list">${hist.map(histRow).join('') || '<li class="muted">Nenhum valor guardado ainda.</li>'}</ul></div>
  <a href="#/objetivos" class="btn ghost block">‹ Objetivos</a>`;
}

function renderReports() {
  const type = ui.reportType;
  const br = categoryBreakdown(ui.month, type);
  const evo = C.monthlyEvolution(S.transactions, ui.month, 6, S.cards);
  return `${monthNav()}
  <div class="seg"><button class="${type === 'expense' ? 'on' : ''}" data-action="report-type" data-k="expense">Despesas</button>
    <button class="${type === 'income' ? 'on' : ''}" data-action="report-type" data-k="income">Receitas</button></div>
  <div class="card"><h2>Por categoria <span class="${type}">${brl(br.total)}</span></h2>
    ${br.total ? `<div class="donut-wrap" style="justify-content:center;margin-bottom:8px">${donut(br.items, 150)}</div>
    <ul class="list">${br.items.map((i) => `<li data-action="cat-drill" data-id="${i.category_id || ''}">
      <div class="ico" style="background:${esc(i.color)}22">${esc(i.icon)}</div>
      <div class="grow"><div class="t">${esc(i.name)}</div><div class="bar"><i style="width:${(i.value / br.total) * 100}%;background:${esc(i.color)}"></i></div></div>
      <div class="amt">${brl(i.value)}<div class="small muted">${((i.value / br.total) * 100).toFixed(1).replace('.', ',')}%</div></div></li>`).join('')}</ul>`
      : '<div class="empty">Nada registrado neste mês.</div>'}
  </div>
  <div class="card"><h2>Evolução (6 meses)</h2>${bars(evo)}
    <ul class="list small" style="margin-top:8px">${evo.slice().reverse().map((e) => `<li style="cursor:default">
      <div class="grow">${cap(monthLabel(e.ym))}</div>
      <div class="income">${brl(e.income)}</div><div class="expense">${brl(e.expense)}</div>
      <strong class="${e.result < 0 ? 'expense' : 'income'}" style="min-width:90px;text-align:right">${brl(e.result, { sign: true })}</strong></li>`).join('')}</ul>
  </div>
  <div class="card"><h2>Exportar</h2><div class="grid2">
    <button class="btn ghost" data-action="export-csv" data-scope="month">CSV do mês</button>
    <button class="btn ghost" data-action="export-csv" data-scope="all">CSV completo</button></div>
    <p class="small muted">Abre no Excel (separado por ponto e vírgula).</p></div>`;
}

function renderSettings() {
  const cfg = Sync.getConfig(), ses = Sync.getSession();
  let cloud;
  if (!cfg) {
    cloud = `<p class="small muted">Cole os dados do seu projeto Supabase (Project Settings → API). Veja o guia LEIA-ME.</p>
      <form id="cfg-form"><div class="field"><label>Project URL</label><input name="url" type="url" placeholder="https://xxxx.supabase.co" required autocapitalize="off"></div>
      <div class="field"><label>Chave pública (anon / publishable)</label><input name="key" required autocapitalize="off" autocomplete="off"></div>
      <button class="btn block">Salvar</button></form>`;
  } else if (!ses) {
    cloud = `<p class="small muted">Projeto: ${esc(cfg.url)}</p>
      <form id="login-form"><div class="field"><label>E-mail</label><input name="email" type="email" required autocomplete="username"></div>
      <div class="field"><label>Senha</label><input name="password" type="password" required autocomplete="current-password"></div>
      <button class="btn block">Entrar e sincronizar</button></form>
      <button class="btn ghost block" style="margin-top:8px" data-action="reset-cfg">Trocar projeto</button>`;
  } else {
    cloud = `<div class="spread"><span>Conectado como</span><strong>${esc(ses.email || '')}</strong></div>
      <div class="spread small muted" style="margin:6px 0 10px"><span>Última sincronização</span><span id="last-sync">—</span></div>
      <div class="grid2"><button class="btn" data-action="sync-now">Sincronizar agora</button><button class="btn ghost" data-action="logout">Sair</button></div>
      <button class="btn ghost block" style="margin-top:8px" data-action="change-password">Trocar senha</button>`;
  }
  const accs = live(S.accounts).sort((a, b) => a.archived - b.archived || a.name.localeCompare(b.name));
  return `
  <div class="card"><h2>☁️ Nuvem (Supabase)</h2>${cloud}</div>
  <div class="card"><h2>Contas <button class="btn ghost sm" data-action="new-account">+ Conta</button></h2>
    <ul class="list">${accs.map((a) => `<li data-action="edit-account" data-id="${a.id}">${accIcon(a)}<div class="grow t">${esc(a.name)}${a.archived ? ' <span class="badge">arquivada</span>' : ''}</div>
      <div class="amt">${brl(C.accountBalance(a, S.transactions))}</div></li>`).join('')}</ul></div>
  <div class="card"><h2>Ordem dos painéis no Início</h2>
    <p class="small muted" style="margin:-4px 0 6px">O saldo fica sempre no topo.</p>
    <ul class="list">${homeOrder().map((k, i, arr) => `<li style="cursor:default" data-panel="${k}"><div class="grow t">${HOME_PANELS[k]}</div>
      <button class="btn ghost sm" data-action="home-move" data-k="${k}" data-d="-1" aria-label="Subir ${HOME_PANELS[k]}" ${i === 0 ? 'disabled' : ''}>↑</button>
      <button class="btn ghost sm" data-action="home-move" data-k="${k}" data-d="1" aria-label="Descer ${HOME_PANELS[k]}" ${i === arr.length - 1 ? 'disabled' : ''}>↓</button></li>`).join('')}</ul></div>
  <div class="card"><h2>Categorias <button class="btn ghost sm" data-action="new-category">+ Categoria</button></h2>
    ${['expense', 'income'].map((t) => `<div class="small muted" style="margin-top:6px">${t === 'expense' ? 'Despesas' : 'Receitas'}</div>
      <ul class="list">${cats(t).map((c) => `<li data-action="edit-category" data-id="${c.id}">
      <div class="ico" style="background:${esc(c.color)}22">${esc(c.icon)}</div><div class="grow t">${esc(c.name)}</div></li>`).join('')}</ul>`).join('')}
  </div>
  <div class="card"><h2>Backup</h2><div class="grid2">
    <button class="btn ghost" data-action="export-json">Exportar backup</button>
    <label class="btn ghost">Importar backup<input type="file" id="import-file" accept=".json,application/json" hidden></label></div>
    <p class="small muted">O backup é um arquivo .json com todos os seus dados.</p></div>
  <p class="small muted" style="text-align:center">Finanças v${VERSION}</p>`;
}

function renderWelcome() {
  return `<div class="welcome"><div class="logo">💰</div><h2>Bem-vindo ao Finanças</h2>
    <p>Seu controle financeiro pessoal. Os dados ficam no aparelho e funcionam sem internet.</p>
    <button class="btn block" data-action="start-local">Começar</button>
    <p class="small">Já usa em outro aparelho ou quer configurar a nuvem agora?</p>
    <button class="btn ghost block" data-action="start-cloud">Conectar ao Supabase</button></div>`;
}

// ---------- roteamento ----------
const TITLES = { inicio: 'Início', lancamentos: 'Lançamentos', cartoes: 'Cartões', relatorios: 'Relatórios', ajustes: 'Ajustes', fatura: 'Fatura', objetivos: 'Objetivos', objetivo: 'Objetivo', conta: 'Conta' };
const TAB_OF = { fatura: 'cartoes', objetivos: 'inicio', objetivo: 'inicio', conta: 'inicio' };
// No Início o título do topo é o mês, com setas; tocar no mês volta para o mês atual.
const topMonth = () => `<span class="top-month">
  <button data-action="month" data-d="-1" aria-label="Mês anterior">‹</button>
  <button data-action="month-today" class="m ${ui.month === C.monthOf(today()) ? '' : 'other'}">${cap(monthLabel(ui.month))}</button>
  <button data-action="month" data-d="1" aria-label="Próximo mês">›</button></span>`;
const onboarded = () => localStorage.getItem('financas.onboarded') === '1';

function render() {
  const [name = 'inicio', ...args] = location.hash.replace(/^#\/?/, '').split('/');
  const view = $('#view');
  const y = name === render.last ? window.scrollY : 0;
  let html;
  if (!onboarded() && name !== 'ajustes') { html = renderWelcome(); $('#title').classList.remove('has-month'); $('#title').textContent = 'Finanças'; }
  else {
    const fn = { inicio: renderHome, lancamentos: renderTransactions, cartoes: renderCards, relatorios: renderReports, ajustes: renderSettings, fatura: renderInvoice, objetivos: renderGoals, objetivo: renderGoal, conta: renderAccount }[name] || renderHome;
    html = fn(...args);
    const isHome = !TITLES[name] || name === 'inicio';
    $('#title').classList.toggle('has-month', isHome);
    if (isHome) $('#title').innerHTML = topMonth(); else $('#title').textContent = TITLES[name];
  }
  const searchFocused = document.activeElement?.id === 'tx-search';
  view.innerHTML = html;
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.tab === (TAB_OF[name] || name)));
  if (searchFocused) { const s = $('#tx-search'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  if (name === 'ajustes') DB.getMeta('lastSync').then((v) => { const el = $('#last-sync'); if (el && v) el.textContent = new Date(v).toLocaleString('pt-BR'); });
  window.scrollTo(0, y);
  render.last = name;
}

// ---------- formulário de lançamento ----------
// Lançamento novo já preparado conforme a tela aberta (filtro de Lançamentos ou fatura de um cartão).
function txPreset() {
  const [name, ...args] = location.hash.replace(/^#\/?/, '').split('/');
  if (name === 'fatura') {
    const c = activeCards().find((x) => x.id === args[0]);
    if (!c) return {};
    const ym = args[1] || C.invoiceMonthFor(c, today());
    return { type: 'expense', source: 'card:' + c.id, date: C.invoiceDateFor(c, ym, today()), invoice_month: ym };
  }
  if (name === 'conta') {
    const a = activeAccounts().find((x) => x.id === args[0]);
    const cur = C.monthOf(today());
    return a ? { type: 'expense', source: 'acc:' + a.id, ...(ui.month !== cur ? { date: ui.month > cur ? ui.month + '-01' : C.monthEnd(ui.month), paid: ui.month < cur } : {}) } : {};
  }
  if (name !== 'lancamentos') return {};
  const lastCard = (localStorage.getItem('financas.lastSource') || '').match(/^card:(.+)$/)?.[1];
  const card = activeCards().find((c) => c.id === lastCard) || activeCards()[0];
  return {
    income: { type: 'income' },
    expense: { type: 'expense' },
    card: card ? { type: 'expense', source: 'card:' + card.id } : { type: 'expense' },
    transfer: { type: 'transfer' },
    pending: { type: 'expense', paid: false, accountOnly: true },
  }[ui.txFilter] || {};
}

function txForm(existing, preset = {}) {
  const editing = !!existing;
  if (existing?.type === 'card_payment') return payForm(existing.card_id, existing.invoice_month, existing);
  if (!activeAccounts().length && !activeCards().length) { toast('Crie uma conta primeiro'); return accountForm(); }
  const last = localStorage.getItem('financas.lastSource');
  const defaultAcc = 'acc:' + (activeAccounts().find((a) => a.kind === 'corrente') || activeAccounts()[0])?.id;
  const { accountOnly, ...pre } = preset;
  const f = existing ? {
    ...existing, source: existing.card_id ? 'card:' + existing.card_id : 'acc:' + existing.account_id,
  } : {
    type: 'expense', amount: 0, description: '', category_id: null, date: today(), paid: true, notes: '',
    source: last && (byId('accounts', last.slice(4)) || byId('cards', last.slice(5))) ? last : defaultAcc,
    to_account_id: activeAccounts()[1]?.id, installments: 1, repeat: 1,
    ...pre,
  };
  if (accountOnly && !f.source?.startsWith('acc:')) f.source = defaultAcc;
  // Fatura: segue a data até a pessoa escolher outra (ou vir escolhida da tela da fatura / do lançamento editado).
  const autoInv = () => { const cd = f.source?.startsWith('card:') && byId('cards', f.source.slice(5)); return cd ? C.invoiceMonthFor(cd, f.date) : null; };
  let invManual = editing ? !!existing.invoice_month && existing.invoice_month !== autoInv() : !!pre.invoice_month;
  // Receita só cai no cartão (estorno) se isso foi pedido; o último cartão usado não vale para receitas.
  const accountForIncome = () => { if (!editing && f.type === 'income' && !pre.source && f.source?.startsWith('card:')) f.source = defaultAcc; };
  accountForIncome();
  // Estorno (receita no cartão) só nasce pelo botão "Lançar estorno" da fatura; Receita comum não oferece cartões.
  const refund = f.type === 'income' && !!f.source?.startsWith('card:') && (editing || !!pre.source?.startsWith('card:'));

  const sourceOptions = () => {
    const cardOpts = () => activeCards().map((x) => `<option value="card:${x.id}">💳 ${esc(x.name)}</option>`).join('');
    if (refund) return cardOpts();
    const a = activeAccounts().map((x) => `<option value="acc:${x.id}">🏦 ${esc(x.name)}</option>`).join('');
    return a + (f.type === 'expense' ? cardOpts() : '');
  };

  const html = `
    ${editing || refund ? '' : `<div class="seg" id="f-type">
      <button type="button" data-t="expense">Despesa</button><button type="button" data-t="income">Receita</button><button type="button" data-t="transfer">Transferência</button></div>`}
    <input class="amount-input" id="f-amount" inputmode="numeric" autocomplete="off" aria-label="Valor" data-cents="${f.amount || 0}">
    <div class="field"><label>Descrição</label><input id="f-desc" value="${esc(f.description)}" placeholder="Opcional" maxlength="120" autocomplete="off" enterkeyhint="done">
      <div class="sugs hidden" id="f-sugs"></div></div>
    <div id="f-cat-wrap" class="field"><label>Categoria</label><select id="f-cat"></select></div>
    <div id="f-src-wrap" class="field"><label id="f-src-label">Pago com</label><select id="f-src"></select></div>
    <div id="f-inv-wrap" class="field hidden"><label>Fatura</label><select id="f-inv"></select></div>
    <div id="f-to-wrap" class="field"><label>Para a conta</label><select id="f-to">${activeAccounts().map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Data</label><input id="f-date" type="date" value="${f.date}" required>
      <div class="quick"><button type="button" class="chip" data-q="0">Hoje</button><button type="button" class="chip" data-q="-1">Ontem</button></div></div>
    ${editing ? '' : `<div class="grid2">
      <div class="field" id="f-inst-wrap"><label>Parcelas</label><select id="f-inst">${Array.from({ length: 24 }, (_, i) => `<option value="${i + 1}">${i === 0 ? 'À vista' : i + 1 + 'x'}</option>`).join('')}</select></div>
      <div class="field" id="f-rep-wrap"><label>Repetir</label><select id="f-rep">${Array.from({ length: 24 }, (_, i) => `<option value="${i + 1}">${i === 0 ? 'Não repetir' : i + 1 + ' meses'}</option>`).join('')}</select></div></div>`}
    <label class="switch" id="f-paid-wrap"><span id="f-paid-label">Já foi pago</span><input type="checkbox" id="f-paid" ${f.paid ? 'checked' : ''}></label>
    <div class="field"><label>Observação</label><textarea id="f-notes" maxlength="500">${esc(f.notes || '')}</textarea></div>
    ${editing && f.installment_total > 1 ? `<p class="small muted">Parcela ${f.installment_no} de ${f.installment_total}. A alteração vale só para esta parcela.</p>` : ''}
    <div class="actions"><button class="btn block" id="f-save">Salvar</button>
      ${editing ? '<button class="btn danger block" id="f-del">Excluir</button>' : ''}</div>`;

  openSheet(refund ? (editing ? 'Editar estorno' : 'Estorno no cartão') : editing ? 'Editar lançamento' : 'Novo lançamento', html, (sh) => {
    const amt = $('#f-amount', sh);
    bindAmount(amt);
    const refresh = () => {
      sh.querySelectorAll('#f-type button').forEach((b) => b.classList.toggle('on', b.dataset.t === f.type));
      amt.className = 'amount-input ' + f.type;
      const isT = f.type === 'transfer';
      $('#f-cat-wrap', sh).classList.toggle('hidden', isT);
      $('#f-to-wrap', sh).classList.toggle('hidden', !isT);
      $('#f-src-label', sh).textContent = isT ? 'Da conta' : f.type === 'income' ? 'Recebido em' : 'Pago com';
      const src = $('#f-src', sh);
      src.innerHTML = sourceOptions();
      if (![...src.options].some((o) => o.value === f.source)) f.source = src.options[0]?.value;
      src.value = f.source;
      if (isT) { // destino padrão: uma conta diferente da origem
        const to = $('#f-to', sh), srcId = f.source?.slice(4);
        if (!f.to_account_id || f.to_account_id === srcId) f.to_account_id = activeAccounts().find((a) => a.id !== srcId)?.id || f.to_account_id;
        if (f.to_account_id) to.value = f.to_account_id;
      }
      const isCard = f.source?.startsWith('card:');
      if (f.type === 'income' && isCard) $('#f-src-label', sh).textContent = 'Estorno no cartão';
      // escolha da fatura (anteriores, a da data e a seguinte)
      const invCard = isCard && !isT ? byId('cards', f.source.slice(5)) : null;
      $('#f-inv-wrap', sh).classList.toggle('hidden', !invCard);
      if (invCard) {
        const choices = C.invoiceChoices(invCard, dateIn.value || today(), editing && existing.card_id === invCard.id ? existing.invoice_month : null, today());
        if (!invManual || !choices.some((x) => x.ym === f.invoice_month)) { f.invoice_month = choices.find((x) => x.isDefault).ym; invManual = false; }
        const ddmm = (d) => d.slice(8) + '/' + d.slice(5, 7);
        $('#f-inv', sh).innerHTML = choices.map((x) => {
          const paga = C.invoiceSummary(invCard, x.ym, S.transactions).status === 'paga';
          return `<option value="${x.ym}">${cap(monthLabel(x.ym))} · vence ${ddmm(x.due)}${x.isOpen ? ' · atual' : ''}${paga ? ' · paga' : ''}</option>`;
        }).join('');
        $('#f-inv', sh).value = f.invoice_month;
      }
      $('#f-paid-wrap', sh).classList.toggle('hidden', isCard);
      $('#f-paid-label', sh).textContent = f.type === 'income' ? 'Já foi recebido' : 'Já foi pago';
      const inst = $('#f-inst-wrap', sh), rep = $('#f-rep-wrap', sh);
      if (inst) {
        inst.classList.toggle('hidden', !isCard || f.type !== 'expense');
        if (!isCard || f.type !== 'expense') $('#f-inst', sh).value = '1';
        rep.classList.toggle('hidden', Number($('#f-inst', sh).value) > 1);
      }
      if (!isT) {
        const list = cats(f.type);
        $('#f-cat', sh).innerHTML = `<option value="">${list.length ? 'Escolha a categoria' : 'Crie categorias em Ajustes'}</option>`
          + list.map((c) => `<option value="${c.id}">${esc(c.icon)} ${esc(c.name)}</option>`).join('');
        $('#f-cat', sh).value = f.category_id || '';
      }
    };
    sh.querySelectorAll('#f-type button').forEach((b) => b.addEventListener('click', () => {
      if (f.type !== b.dataset.t) { f.type = b.dataset.t; f.category_id = null; catManual = false; accountForIncome(); }
      refresh();
    }));
    $('#f-cat', sh).addEventListener('change', (e) => { f.category_id = e.target.value || null; catManual = !!f.category_id; });
    // Memória da descrição: sugere lançamentos anteriores e traz a categoria usada da última vez.
    const descIn = $('#f-desc', sh), sugs = $('#f-sugs', sh);
    let catManual = !!f.category_id;
    const showSugs = () => {
      if (f.type === 'transfer') { sugs.classList.add('hidden'); return; }
      const list = C.descriptionSuggestions(S.transactions, { type: f.type, query: descIn.value, limit: 5 })
        .filter((x) => x.description !== descIn.value.trim() || !f.category_id);
      sugs.innerHTML = list.map((x) => { const ct = x.category_id ? byId('categories', x.category_id) : null;
        return `<button type="button" class="sug" data-d="${esc(x.description)}" data-c="${x.category_id || ''}">${ct ? esc(ct.icon) + ' ' : ''}${esc(x.description)}</button>`; }).join('');
      sugs.classList.toggle('hidden', !list.length);
    };
    const catFromMemory = () => {
      if (catManual || f.type === 'transfer') return;
      const id = C.categoryForDescription(S.transactions, f.type, descIn.value);
      if (id && cats(f.type).some((x) => x.id === id)) { f.category_id = id; $('#f-cat', sh).value = id; }
    };
    descIn.addEventListener('focus', showSugs);
    descIn.addEventListener('input', () => { showSugs(); catFromMemory(); });
    descIn.addEventListener('blur', () => setTimeout(() => sugs.classList.add('hidden'), 200));
    sugs.addEventListener('pointerdown', (e) => e.preventDefault()); // mantém o foco ao tocar na sugestão
    sugs.addEventListener('click', (e) => {
      const b = e.target.closest('.sug'); if (!b) return;
      descIn.value = b.dataset.d;
      if (b.dataset.c && cats(f.type).some((x) => x.id === b.dataset.c)) { f.category_id = b.dataset.c; catManual = true; $('#f-cat', sh).value = b.dataset.c; }
      sugs.classList.add('hidden'); descIn.blur();
    });
    $('#f-src', sh).addEventListener('change', (e) => { f.source = e.target.value; invManual = false; refresh(); });
    $('#f-inv', sh).addEventListener('change', (e) => { f.invoice_month = e.target.value; invManual = true; });
    $('#f-to', sh).addEventListener('change', (e) => { f.to_account_id = e.target.value; });
    $('#f-inst', sh)?.addEventListener('change', refresh);
    const dateIn = $('#f-date', sh);
    const syncPaid = () => { if (!editing) $('#f-paid', sh).checked = dateIn.value <= today(); f.date = dateIn.value; refresh(); };
    dateIn.addEventListener('change', syncPaid);
    sh.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => {
      const d = new Date(); d.setDate(d.getDate() + Number(b.dataset.q)); dateIn.value = C.todayStr(d); syncPaid();
    }));
    refresh();
    if (!editing) setTimeout(() => amt.focus(), 250);

    $('#f-save', sh).addEventListener('click', async () => {
      try {
        const amount = centsOf(amt);
        if (amount <= 0) throw new Error('Informe o valor');
        const date = dateIn.value;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Informe a data');
        const [kind, srcId] = (f.source || '').split(':');
        const card = kind === 'card' ? byId('cards', srcId) : null;
        if (!srcId) throw new Error('Escolha a conta');
        const isT = f.type === 'transfer';
        const toId = $('#f-to', sh).value;
        if (isT && toId === srcId) throw new Error('Escolha contas diferentes');
        const desc = $('#f-desc', sh).value.trim();
        const fields = {
          type: f.type, amount, date, notes: $('#f-notes', sh).value.trim() || null,
          description: desc || (isT ? 'Transferência' : f.category_id ? catOf(f.category_id).name : ''),
          category_id: isT ? null : f.category_id,
          account_id: card ? null : srcId, card_id: card ? card.id : null, to_account_id: isT ? toId : null,
          paid: card ? true : $('#f-paid', sh).checked,
        };
        if (editing) {
          const upd = { ...existing, ...fields };
          if (card) upd.invoice_month = f.invoice_month || C.invoiceMonthFor(card, date);
          if (!card) upd.invoice_month = null;
          await save('transactions', [upd]);
          toast('Lançamento atualizado');
        } else {
          const installments = Number($('#f-inst', sh).value), repeatMonths = Number($('#f-rep', sh).value);
          const rows = C.buildTransactions(fields, { installments, repeatMonths: installments > 1 ? 1 : repeatMonths, card, newId: uuid, today: today(), invoiceMonth: card ? f.invoice_month : null });
          await save('transactions', rows);
          localStorage.setItem('financas.lastSource', f.source);
          toast(rows.length > 1 ? `${rows.length} lançamentos criados` : 'Lançamento salvo');
        }
        closeSheet();
      } catch (e) { toast(e.message); }
    });

    $('#f-del', sh)?.addEventListener('click', async () => {
      const groupKey = existing.installment_group ? 'installment_group' : existing.recurrence_group ? 'recurrence_group' : null;
      let rows = [existing];
      if (groupKey) {
        const others = live(S.transactions).filter((t) => t[groupKey] === existing[groupKey] && t.id !== existing.id && t.date >= existing.date);
        if (others.length && confirm(`Excluir também ${others.length} ${groupKey === 'installment_group' ? 'parcela(s) seguinte(s)' : 'repetição(ões) seguinte(s)'}?\n\nOK = excluir todas · Cancelar = só esta`)) rows = rows.concat(others);
        else if (!confirm('Excluir só este lançamento?')) return;
      } else if (!confirm('Excluir este lançamento?')) return;
      await softDelete('transactions', rows);
      // lançamento que veio de um objetivo: o movimento do objetivo sai junto
      const ids = new Set(rows.map((r) => r.id));
      const linked = live(S.goal_entries).filter((e) => e.transaction_id && ids.has(e.transaction_id));
      if (linked.length) await softDelete('goal_entries', linked);
      closeSheet(); toast(rows.length > 1 ? `${rows.length} lançamentos excluídos` : 'Lançamento excluído');
    });
  });
}

function payForm(cardId, ym, existing) {
  const c = byId('cards', cardId);
  const inv = C.invoiceSummary(c, ym, S.transactions);
  const amount = existing ? existing.amount : inv.remaining;
  openSheet(existing ? 'Pagamento de fatura' : `Pagar fatura ${monthLabel(ym)}`, `
    <input class="amount-input expense" id="p-amount" inputmode="numeric" data-cents="${amount}" aria-label="Valor pago">
    <p class="small muted" style="text-align:center;margin-top:-6px">${esc(c.name)} · total da fatura ${brl(inv.total)}</p>
    <div class="field"><label>Pagar com a conta</label><select id="p-acc">${activeAccounts().map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Data do pagamento</label><input id="p-date" type="date" value="${existing?.date || today()}"></div>
    <div class="actions"><button class="btn block" id="p-save">Confirmar pagamento</button>
    ${existing ? '<button class="btn danger block" id="p-del">Excluir pagamento</button>' : ''}</div>`, (sh) => {
    bindAmount($('#p-amount', sh));
    const accSel = $('#p-acc', sh);
    const pref = existing?.account_id || c.account_id;
    if (pref && byId('accounts', pref)) accSel.value = pref;
    $('#p-save', sh).addEventListener('click', async () => {
      const amt = centsOf($('#p-amount', sh));
      if (amt <= 0) return toast('Informe o valor');
      if (!accSel.value) return toast('Crie uma conta primeiro');
      await save('transactions', [{
        ...(existing || { id: uuid() }), type: 'card_payment', amount: amt, card_id: c.id, invoice_month: ym,
        account_id: accSel.value, date: $('#p-date', sh).value, paid: true, category_id: null,
        description: `Fatura ${c.name} (${monthLabel(ym).split(' ')[0]})`,
      }]);
      closeSheet(); toast('Pagamento registrado');
    });
    $('#p-del', sh)?.addEventListener('click', async () => {
      if (!confirm('Excluir este pagamento?')) return;
      await softDelete('transactions', [existing]); closeSheet(); toast('Pagamento excluído');
    });
  });
}

function accountForm(acc) {
  openSheet(acc ? 'Editar conta' : 'Nova conta', `
    <div class="field"><label>Nome</label><input id="a-name" value="${esc(acc?.name || '')}" required maxlength="60" placeholder="Ex.: Nubank, Itaú, Carteira"></div>
    <div class="field"><label>Tipo</label><select id="a-kind">
      <option value="corrente">Conta corrente</option><option value="poupanca">Poupança</option><option value="dinheiro">Dinheiro</option><option value="outra">Outra</option></select></div>
    <div class="field"><label>Saldo inicial</label><input id="a-bal" inputmode="numeric" data-cents="${Math.abs(acc?.initial_balance || 0)}">
      <label class="switch"><span class="small">Saldo inicial negativo</span><input type="checkbox" id="a-neg" ${(acc?.initial_balance || 0) < 0 ? 'checked' : ''}></label></div>
    <div class="field"><label>Cor do ícone</label><input id="a-color" type="color" value="${acc?.color || '#0f766e'}" style="height:44px;padding:4px"></div>
    ${acc ? `<label class="switch"><span>Arquivada (some das listas)</span><input type="checkbox" id="a-arch" ${acc.archived ? 'checked' : ''}></label>` : ''}
    <div class="actions"><button class="btn block" id="a-save">Salvar</button>${acc ? '<button class="btn danger block" id="a-del">Excluir conta</button>' : ''}</div>`, (sh) => {
    $('#a-kind', sh).value = acc?.kind || 'corrente';
    bindAmount($('#a-bal', sh));
    $('#a-save', sh).addEventListener('click', async () => {
      const name = $('#a-name', sh).value.trim();
      if (!name) return toast('Informe o nome');
      const bal = centsOf($('#a-bal', sh)) * ($('#a-neg', sh).checked ? -1 : 1);
      await save('accounts', [{ ...(acc || { id: uuid() }), name, kind: $('#a-kind', sh).value, initial_balance: bal, color: $('#a-color', sh).value, archived: $('#a-arch', sh)?.checked || false }]);
      closeSheet(); toast('Conta salva');
    });
    $('#a-del', sh)?.addEventListener('click', async () => {
      const used = live(S.transactions).some((t) => t.account_id === acc.id || t.to_account_id === acc.id);
      if (used) return toast('Esta conta tem lançamentos. Arquive em vez de excluir.');
      if (!confirm('Excluir esta conta?')) return;
      await softDelete('accounts', [acc]); closeSheet(); toast('Conta excluída');
    });
  });
}

function cardForm(card) {
  openSheet(card ? 'Editar cartão' : 'Novo cartão', `
    <div class="field"><label>Nome</label><input id="c-name" value="${esc(card?.name || '')}" maxlength="60" placeholder="Ex.: Nubank, Inter"></div>
    <div class="field"><label>Limite</label><input id="c-limit" inputmode="numeric" data-cents="${card?.credit_limit || 0}"></div>
    <div class="grid2"><div class="field"><label>Dia de fechamento</label><input id="c-close" type="number" min="1" max="31" inputmode="numeric" value="${card?.closing_day || ''}"></div>
      <div class="field"><label>Dia de vencimento</label><input id="c-due" type="number" min="1" max="31" inputmode="numeric" value="${card?.due_day || ''}"></div></div>
    <p class="small muted" style="margin-top:-6px">Compras a partir do dia de fechamento entram na fatura seguinte.</p>
    <div class="field"><label>Conta que paga a fatura</label><select id="c-acc">${activeAccounts().map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Cor</label><input id="c-color" type="color" value="${card?.color || '#6b5bd6'}" style="height:44px;padding:4px"></div>
    ${card ? `<label class="switch"><span>Arquivado</span><input type="checkbox" id="c-arch" ${card.archived ? 'checked' : ''}></label>` : ''}
    <div class="actions"><button class="btn block" id="c-save">Salvar</button>${card ? '<button class="btn danger block" id="c-del">Excluir cartão</button>' : ''}</div>`, (sh) => {
    bindAmount($('#c-limit', sh));
    if (card?.account_id) $('#c-acc', sh).value = card.account_id;
    $('#c-save', sh).addEventListener('click', async () => {
      const name = $('#c-name', sh).value.trim();
      const cl = Number($('#c-close', sh).value), du = Number($('#c-due', sh).value);
      if (!name) return toast('Informe o nome');
      if (!(cl >= 1 && cl <= 31 && du >= 1 && du <= 31)) return toast('Dias devem ser de 1 a 31');
      const upd = { ...(card || { id: uuid() }), name, credit_limit: centsOf($('#c-limit', sh)), closing_day: cl, due_day: du,
        account_id: $('#c-acc', sh).value || null, color: $('#c-color', sh).value, archived: $('#c-arch', sh)?.checked || false };
      const rows = [];
      // Se o fechamento mudou, reposiciona compras à vista ainda não pagas nas faturas certas.
      if (card && card.closing_day !== cl) {
        for (const t of live(S.transactions)) {
          if (t.card_id !== card.id || t.type === 'card_payment' || t.installment_total > 1) continue;
          if (t.invoice_month !== C.invoiceMonthFor(card, t.date)) continue; // fatura escolhida à mão: fica onde está
          const nm = C.invoiceMonthFor(upd, t.date);
          if (nm !== t.invoice_month && C.invoiceSummary(card, t.invoice_month, S.transactions).status !== 'paga') rows.push({ ...t, invoice_month: nm });
        }
      }
      await save('cards', [upd]);
      if (rows.length) await save('transactions', rows);
      closeSheet(); toast('Cartão salvo');
    });
    $('#c-del', sh)?.addEventListener('click', async () => {
      if (live(S.transactions).some((t) => t.card_id === card.id)) return toast('Este cartão tem lançamentos. Arquive em vez de excluir.');
      if (!confirm('Excluir este cartão?')) return;
      await softDelete('cards', [card]); closeSheet(); toast('Cartão excluído');
    });
  });
}

function categoryForm(cat) {
  openSheet(cat ? 'Editar categoria' : 'Nova categoria', `
    <div class="seg" id="k-type"><button type="button" data-t="expense">Despesa</button><button type="button" data-t="income">Receita</button></div>
    <div class="grid2"><div class="field"><label>Ícone (emoji)</label><input id="k-icon" value="${esc(cat?.icon || '🏷️')}" maxlength="4" style="text-align:center;font-size:22px"></div>
    <div class="field"><label>Cor</label><input id="k-color" type="color" value="${cat?.color || '#0f766e'}" style="height:48px;padding:4px"></div></div>
    <div class="field"><label>Nome</label><input id="k-name" value="${esc(cat?.name || '')}" maxlength="40"></div>
    <div class="actions"><button class="btn block" id="k-save">Salvar</button>${cat ? '<button class="btn danger block" id="k-del">Excluir categoria</button>' : ''}</div>`, (sh) => {
    let type = cat?.type || 'expense';
    const seg = () => sh.querySelectorAll('#k-type button').forEach((b) => b.classList.toggle('on', b.dataset.t === type));
    sh.querySelectorAll('#k-type button').forEach((b) => b.addEventListener('click', () => { type = b.dataset.t; seg(); }));
    seg();
    $('#k-save', sh).addEventListener('click', async () => {
      const name = $('#k-name', sh).value.trim();
      if (!name) return toast('Informe o nome');
      await save('categories', [{ ...(cat || { id: uuid(), parent_id: null }), name, type, icon: $('#k-icon', sh).value.trim() || '🏷️', color: $('#k-color', sh).value }]);
      closeSheet(); toast('Categoria salva');
    });
    $('#k-del', sh)?.addEventListener('click', async () => {
      if (!confirm('Excluir esta categoria? Os lançamentos dela continuam, mas ficam sem categoria nos relatórios.')) return;
      await softDelete('categories', [cat]); closeSheet(); toast('Categoria excluída');
    });
  });
}

// ---------- objetivos (formulários) ----------
function goalForm(goal) {
  openSheet(goal ? 'Editar objetivo' : 'Novo objetivo', `
    <div class="field"><label>Nome</label><input id="g-name" value="${esc(goal?.name || '')}" maxlength="60" placeholder="Ex.: Viagem, Reserva de emergência"></div>
    <div class="field"><label>Meta (valor a alcançar)</label><input id="g-target" class="amount-input" inputmode="numeric" data-cents="${goal?.target_amount || 0}"></div>
    <div class="field"><label>Prazo (opcional)</label><input id="g-deadline" type="date" value="${goal?.deadline || ''}"></div>
    <div class="grid2"><div class="field"><label>Ícone (emoji)</label><input id="g-icon" value="${esc(goal?.icon || '🎯')}" maxlength="4" style="text-align:center;font-size:22px"></div>
      <div class="field"><label>Cor</label><input id="g-color" type="color" value="${goal?.color || '#0f766e'}" style="height:48px;padding:4px"></div></div>
    ${goal ? `<label class="switch"><span>Arquivado</span><input type="checkbox" id="g-arch" ${goal.archived ? 'checked' : ''}></label>` : ''}
    <div class="actions"><button class="btn block" id="g-save">Salvar</button>${goal ? '<button class="btn danger block" id="g-del">Excluir objetivo</button>' : ''}</div>`, (sh) => {
    bindAmount($('#g-target', sh));
    if (!goal) setTimeout(() => $('#g-name', sh).focus(), 250);
    $('#g-save', sh).addEventListener('click', async () => {
      const name = $('#g-name', sh).value.trim();
      const target = centsOf($('#g-target', sh));
      if (!name) return toast('Informe o nome');
      if (target <= 0) return toast('Informe a meta');
      const row = { ...(goal || { id: uuid() }), name, target_amount: target, deadline: $('#g-deadline', sh).value || null,
        icon: $('#g-icon', sh).value.trim() || '🎯', color: $('#g-color', sh).value, archived: $('#g-arch', sh)?.checked || false };
      await save('goals', [row]);
      closeSheet(); toast('Objetivo salvo');
      if (!goal) location.hash = '#/objetivo/' + row.id;
    });
    $('#g-del', sh)?.addEventListener('click', async () => {
      if (!confirm('Excluir este objetivo e o histórico dele?\n\nOs lançamentos já feitos nas contas continuam.')) return;
      const entries = live(S.goal_entries).filter((e) => e.goal_id === goal.id);
      if (entries.length) await softDelete('goal_entries', entries);
      await softDelete('goals', [goal]);
      closeSheet(); toast('Objetivo excluído'); location.hash = '#/objetivos';
    });
  });
}

/** Guardar (deposit) ou retirar (withdraw). Com conta escolhida, lança despesa/receita nela. */
function goalEntryForm(goal, kind, entry) {
  const editing = !!entry;
  const tx = entry?.transaction_id ? byId('transactions', entry.transaction_id) : null;
  if (editing) kind = entry.kind;
  const savedNow = C.goalSaved(goal, S.goal_entries, S.transactions);
  const lastSrc = (() => { try { return localStorage.getItem('financas.lastGoalSource') || ''; } catch { return ''; } })();
  const srcHtml = (k) => `<option value="">${k === 'deposit' ? 'De fora (não mexe nas contas)' : 'Fora das contas (só diminui o objetivo)'}</option>`
    + activeAccounts().map((a) => `<option value="${a.id}">🏦 ${esc(a.name)} (${k === 'deposit' ? 'lança despesa' : 'lança receita'})</option>`).join('');
  openSheet(editing ? (kind === 'deposit' ? 'Editar valor guardado' : 'Editar retirada') : goal.name, `
    ${editing ? '' : `<div class="seg" id="m-kind"><button type="button" data-k="deposit">Guardar</button><button type="button" data-k="withdraw">Retirar</button></div>`}
    <input class="amount-input" id="m-amount" inputmode="numeric" autocomplete="off" aria-label="Valor" data-cents="${tx?.amount || entry?.amount || 0}">
    <p class="small muted" style="text-align:center;margin-top:-6px" id="m-hint"></p>
    ${editing ? `<p class="small muted">${tx ? `${kind === 'deposit' ? 'Saiu da conta' : 'Entrou na conta'} ${esc(accName(tx.account_id))}. A alteração vale também para o lançamento.` : 'Movimento fora das contas.'}</p>`
      : `<div class="field"><label id="m-src-label">De onde vem o dinheiro?</label><select id="m-src"></select></div>`}
    <div class="field"><label>Data</label><input id="m-date" type="date" value="${entry?.date || today()}"></div>
    <div class="field"><label>Observação</label><input id="m-notes" value="${esc(entry?.notes || '')}" maxlength="120" placeholder="Opcional"></div>
    <div class="actions"><button class="btn block" id="m-save">Salvar</button>${editing ? '<button class="btn danger block" id="m-del">Excluir</button>' : ''}</div>`, (sh) => {
    const amt = $('#m-amount', sh);
    bindAmount(amt);
    const refresh = () => {
      sh.querySelectorAll('#m-kind button').forEach((b) => b.classList.toggle('on', b.dataset.k === kind));
      amt.className = 'amount-input ' + (kind === 'deposit' ? 'income' : 'expense');
      $('#m-hint', sh).textContent = `Guardado: ${C.formatBRL(savedNow)} de ${C.formatBRL(goal.target_amount)}`;
      const src = $('#m-src', sh);
      if (src) {
        const keep = src.value;
        src.innerHTML = srcHtml(kind);
        $('#m-src-label', sh).textContent = kind === 'deposit' ? 'De onde vem o dinheiro?' : 'Para onde vai o dinheiro?';
        const want = src.dataset.touched ? keep : lastSrc;
        src.value = [...src.options].some((o) => o.value === want) ? want : '';
      }
    };
    sh.querySelectorAll('#m-kind button').forEach((b) => b.addEventListener('click', () => { kind = b.dataset.k; refresh(); }));
    $('#m-src', sh)?.addEventListener('change', (e) => { e.target.dataset.touched = '1'; });
    refresh();
    if (!editing) setTimeout(() => amt.focus(), 250);

    $('#m-save', sh).addEventListener('click', async () => {
      try {
        const amount = centsOf(amt), date = $('#m-date', sh).value, notes = $('#m-notes', sh).value.trim() || null;
        if (editing) {
          if (amount <= 0) throw new Error('Informe um valor maior que zero');
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Informe a data');
          const without = savedNow - (kind === 'deposit' ? 1 : -1) * (tx?.amount || entry.amount);
          if (kind === 'withdraw' && amount > without) throw new Error('Valor maior que o guardado no objetivo');
          await save('goal_entries', [{ ...entry, amount, date, notes }]);
          if (tx) await save('transactions', [{ ...tx, amount, date, notes, paid: tx.paid || date <= today() }]);
          closeSheet(); toast('Alteração salva'); return;
        }
        const account_id = $('#m-src', sh).value || null;
        const category_id = account_id ? await goalCategory(kind === 'deposit' ? 'expense' : 'income') : null;
        const r = C.buildGoalEntry(goal, { kind, amount, date, notes, account_id, category_id }, { newId: uuid, saved: savedNow, today: today() });
        if (r.tx) await save('transactions', [r.tx]);
        await save('goal_entries', [r.entry]);
        try { localStorage.setItem('financas.lastGoalSource', account_id || ''); } catch {}
        closeSheet();
        const p = goalProg(goal);
        toast(p.done && kind === 'deposit' ? '🎉 Meta alcançada!' : kind === 'deposit' ? 'Valor guardado' : 'Retirada registrada');
      } catch (e) { toast(e.message); }
    });
    $('#m-del', sh)?.addEventListener('click', async () => {
      if (!confirm(tx ? 'Excluir este movimento? O lançamento na conta também será excluído.' : 'Excluir este movimento?')) return;
      await softDelete('goal_entries', [entry]);
      if (tx) await softDelete('transactions', [tx]);
      closeSheet(); toast('Movimento excluído');
    });
  });
}

// ---------- arquivos ----------
async function shareOrDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const file = new File([blob], filename, { type: mime });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function importBackup(file) {
  const data = JSON.parse(await file.text());
  if (data?.app !== 'financas') throw new Error('Arquivo não é um backup do Finanças');
  let n = 0;
  for (const t of DB.TABLES) {
    const local = new Map(S[t].map((r) => [r.id, r]));
    const rows = (data[t] || []).filter((r) => r.id && (!local.has(r.id) || (r.updated_at || '') > (local.get(r.id).updated_at || '')));
    if (rows.length) {
      const marked = rows.map((r) => ({ ...r, _dirty: 1 }));
      await DB.putMany(t, marked); n += rows.length;
    }
  }
  await loadAll(); scheduleSync(); render();
  return n;
}

// ---------- ações (cliques) ----------
const actions = {
  'close-sheet': closeSheet,
  go: (d) => { location.hash = d.href; },
  month: (d) => { ui.month = C.addMonthsYm(ui.month, Number(d.d)); render(); },
  'tx-filter': (d) => { ui.txFilter = d.k; render(); },
  'toggle-hide': () => { ui.hide = !ui.hide; try { localStorage.setItem(HIDE_KEY, ui.hide ? '1' : '0'); } catch {} render(); },
  'new-goal': () => goalForm(),
  'edit-goal': (d) => { const g = byId('goals', d.id); if (g) goalForm(g); },
  'goal-move': (d) => { const g = byId('goals', d.id); if (g) goalEntryForm(g, d.k); },
  'edit-goal-entry': (d) => { const e = byId('goal_entries', d.id); const g = e && byId('goals', e.goal_id); if (g) goalEntryForm(g, e.kind, e); },
  'home-list': (d) => { ui.txFilter = d.k; ui.search = ''; location.hash = '#/lancamentos'; }, // mantém o mês escolhido no Início
  'month-today': () => { ui.month = C.monthOf(today()); render(); },
  'home-move': (d) => {
    const order = homeOrder(), i = order.indexOf(d.k), j = i + Number(d.d);
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    try { localStorage.setItem(ORDER_KEY, JSON.stringify(order)); } catch {}
    render();
  },
  'new-refund': (d) => { const c = byId('cards', d.card); if (c) txForm(null, { type: 'income', source: 'card:' + c.id, date: C.invoiceDateFor(c, d.ym, today()), invoice_month: d.ym }); },
  'report-type': (d) => { ui.reportType = d.k; render(); },
  'cat-drill': (d) => { ui.search = d.id ? catOf(d.id).name : ''; ui.txFilter = ui.reportType; location.hash = '#/lancamentos'; },
  'edit-tx': (d) => { const t = byId('transactions', d.id); if (t) txForm(t); },
  'mark-paid': async (d, el, e) => { e.stopPropagation(); const t = byId('transactions', d.id); await save('transactions', [{ ...t, paid: true }]); toast('Marcado como pago'); },
  'new-account': () => accountForm(),
  'edit-account': (d) => accountForm(byId('accounts', d.id)),
  'new-card': () => { if (!activeAccounts().length) return toast('Crie uma conta antes'); cardForm(); },
  'edit-card': (d, el, e) => { e.stopPropagation(); cardForm(byId('cards', d.id)); },
  'pay-invoice': (d) => payForm(d.card, d.ym),
  'new-category': () => categoryForm(),
  'edit-category': (d) => categoryForm(byId('categories', d.id)),
  'export-csv': (d) => {
    const rows = d.scope === 'month' ? S.transactions.filter((t) => C.txMonth(t, S.cards) === ui.month) : S.transactions;
    const csv = '﻿' + C.toCSV(rows, { card: cardName, account: accName, category: (id) => (id ? catOf(id).name : '') });
    shareOrDownload(`financas-${d.scope === 'month' ? ui.month : 'completo'}.csv`, csv, 'text/csv;charset=utf-8');
  },
  'export-json': () => {
    const data = { app: 'financas', version: VERSION, exported_at: nowIso() };
    for (const t of DB.TABLES) data[t] = S[t].map(({ _dirty, ...r }) => r);
    shareOrDownload(`financas-backup-${today()}.json`, JSON.stringify(data, null, 1), 'application/json');
  },
  'sync-now': () => runSync({ manual: true }).then(render),
  logout: async () => {
    await runSync(); // tenta enviar o que falta antes de apagar
    const n = pendingCount();
    const msg = n ? `${n} ${n === 1 ? 'alteração ainda não foi enviada' : 'alterações ainda não foram enviadas'} para a nuvem (sem internet?). Se sair agora, ${n === 1 ? 'ela se perde' : 'elas se perdem'}. Sair mesmo assim?`
      : 'Sair? Os dados serão apagados deste aparelho. Ao entrar de novo, eles voltam da nuvem.';
    if (!confirm(msg)) return;
    Sync.signOut(); await wipeDevice(); updateDot(); location.hash = '#/ajustes'; render();
  },
  'reset-cfg': () => { Sync.setConfig(null); render(); },
  'change-password': () => openSheet('Trocar senha', `<form id="pw-form">
    <div class="field"><label>Senha atual</label><input name="current" type="password" required autocomplete="current-password"></div>
    <div class="field"><label>Nova senha</label><input name="next" type="password" required autocomplete="new-password"></div>
    <div class="field"><label>Repita a nova senha</label><input name="again" type="password" required autocomplete="new-password"></div>
    <p class="small muted">Mínimo de 6 caracteres. Precisa de internet.</p>
    <button class="btn block">Salvar nova senha</button></form>`),
  'apply-update': () => location.reload(),
  'start-local': async () => { await seedDefaults(); localStorage.setItem('financas.onboarded', '1'); location.hash = '#/inicio'; render(); },
  'start-cloud': () => { location.hash = '#/ajustes'; },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el.dataset, el, e); }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'tx-search') { ui.search = e.target.value; render(); }
});

document.addEventListener('change', async (e) => {
  if (e.target.id === 'import-file' && e.target.files[0]) {
    try { toast(`${await importBackup(e.target.files[0])} registros importados`); } catch (err) { toast(err.message); }
    e.target.value = '';
  }
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    if (e.target.id === 'cfg-form') {
      const url = String(fd.get('url')).trim();
      if (!/^https:\/\//.test(url)) throw new Error('A URL deve começar com https://');
      Sync.setConfig({ url, key: String(fd.get('key')) });
      render();
    } else if (e.target.id === 'pw-form') {
      const next = String(fd.get('next'));
      if (next.length < 6) throw new Error('A nova senha precisa ter pelo menos 6 caracteres');
      if (next !== String(fd.get('again'))) throw new Error('As duas senhas novas não são iguais');
      const btn = e.target.querySelector('button'); btn.disabled = true; btn.textContent = 'Salvando…';
      try { await Sync.changePassword(String(fd.get('current')), next); } finally { btn.disabled = false; btn.textContent = 'Salvar nova senha'; }
      closeSheet(); toast('Senha alterada. Nos outros aparelhos, use a nova senha ao entrar de novo.');
      return;
    } else if (e.target.id === 'login-form') {
      const btn = e.target.querySelector('button'); btn.disabled = true; btn.textContent = 'Entrando…';
      await Sync.signIn(String(fd.get('email')).trim(), String(fd.get('password')));
      const uid = Sync.getSession()?.user_id, owner = localStorage.getItem(OWNER_KEY);
      if (owner && uid && owner !== uid) await wipeDevice(); // dados de outro usuário não sobem para esta conta
      if (uid) localStorage.setItem(OWNER_KEY, uid);
      await Sync.markAllDirty(); // envia o que já existia neste aparelho (uso sem nuvem antes de conectar)
      await loadAll();
      await runSync({ manual: true });
      if (!onboarded()) { await seedDefaults(); localStorage.setItem('financas.onboarded', '1'); }
      location.hash = '#/inicio'; render();
    }
  } catch (err) {
    toast(err.message.includes('Invalid login') ? 'E-mail ou senha incorretos'
      : /failed to fetch|load failed|networkerror/i.test(err.message) ? 'Sem internet: tente de novo quando conectar' : err.message);
    if (e.target.id === 'pw-form') return; // mantém o formulário aberto para corrigir
    render();
  }
});

$('#btn-add').addEventListener('click', () => {
  if (!onboarded()) return toast('Toque em Começar primeiro');
  const [name, id] = location.hash.replace(/^#\/?/, '').split('/');
  const g = name === 'objetivo' && live(S.goals).find((x) => x.id === id);
  if (g) return goalEntryForm(g, 'deposit');   // dentro de um objetivo: guardar valor nele
  if (name === 'objetivos') return goalForm();  // na lista de objetivos: novo objetivo
  txForm(null, txPreset());
});
$('#btn-settings').addEventListener('click', () => { location.hash = '#/ajustes'; });
$('#sheet-backdrop').addEventListener('click', closeSheet);
window.addEventListener('hashchange', () => { closeSheet(); render(); });
window.addEventListener('online', () => runSync());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') runSync(); });

// ---------- início ----------
(async function init() {
  try {
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    await loadAll();
    const ses = Sync.getSession(); // aparelhos que já estavam conectados antes do controle de dono
    if (ses?.user_id && !localStorage.getItem(OWNER_KEY)) localStorage.setItem(OWNER_KEY, ses.user_id);
    render(); updateDot();
    runSync();
    setInterval(() => runSync(), 5 * 60 * 1000);
  } catch (e) {
    $('#view').innerHTML = `<div class="empty">Erro ao abrir o banco local: ${esc(e.message)}</div>`;
  }
  // Aviso de versão nova: o service worker novo assume a página (controllerchange) e aparece a faixa "Atualizar".
  if ('serviceWorker' in navigator && isSecureContext) {
    const hadController = !!navigator.serviceWorker.controller; // na primeira instalação não é atualização
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) $('#update-bar').hidden = false; });
    navigator.serviceWorker.register('sw.js').then((reg) => {
      const check = () => reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      setInterval(check, 30 * 60 * 1000);
    }).catch(() => {});
  }
  try { // depois de atualizar, confirma a versão nova
    const seen = localStorage.getItem('financas.version');
    if (seen && seen !== VERSION) toast(`App atualizado para a versão ${VERSION}`);
    localStorage.setItem('financas.version', VERSION);
  } catch {}
})();

// Exposto para testes automatizados
window.__financas = { S, C, ui };
