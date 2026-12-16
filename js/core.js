// Regras de negócio puras (sem DOM, sem banco). Testadas em tests/core.test.mjs.
// Valores em dinheiro são SEMPRE inteiros em centavos.

// ---------- Dinheiro ----------

/** Converte texto digitado ("1.234,56", "12,5", "R$ 10") em centavos inteiros. */
export function parseBRL(text) {
  if (typeof text === 'number') {
    if (!Number.isInteger(text)) throw new Error('Use centavos inteiros');
    return text;
  }
  let s = String(text ?? '').replace(/R\$|\s/g, '');
  if (!s) return 0;
  const neg = s.startsWith('-');
  s = s.replace(/^-/, '');
  if (!/^[\d.,]+$/.test(s)) throw new Error('Valor inválido: ' + text);
  let reais = s, cents = '0';
  const lastComma = s.lastIndexOf(',');
  if (lastComma >= 0) {
    reais = s.slice(0, lastComma);
    cents = s.slice(lastComma + 1);
    if (cents.length > 2) throw new Error('Valor inválido: ' + text);
  }
  reais = reais.replace(/\./g, '');
  if (cents.length === 1) cents += '0';
  const v = Number(reais || '0') * 100 + Number(cents || '0');
  if (!Number.isSafeInteger(v)) throw new Error('Valor inválido: ' + text);
  return neg ? -v : v;
}

/** Formata centavos como "R$ 1.234,56". */
export function formatBRL(cents, { sign = false } = {}) {
  if (!Number.isInteger(cents)) throw new Error('Use centavos inteiros');
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const reais = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const c = String(abs % 100).padStart(2, '0');
  const prefix = neg ? '-' : sign && cents > 0 ? '+' : '';
  return `${prefix}R$ ${reais},${c}`;
}

/** Divide um total em n partes inteiras; a sobra de centavos vai para a 1ª parcela. */
export function splitCents(total, n) {
  if (!Number.isInteger(total) || !Number.isInteger(n) || n < 1) throw new Error('Parcelamento inválido');
  const base = Math.floor(total / n);
  const rest = total - base * n;
  return Array.from({ length: n }, (_, i) => (i === 0 ? base + rest : base));
}

// ---------- Datas (strings YYYY-MM-DD, sem fuso) ----------

const pad = (n) => String(n).padStart(2, '0');
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m = 1..12
export function ymd(y, m, d) { return `${y}-${pad(m)}-${pad(d)}`; }
export function parseYmd(s) { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; }
export function todayStr(now = new Date()) { return ymd(now.getFullYear(), now.getMonth() + 1, now.getDate()); }
export function monthOf(dateStr) { return dateStr.slice(0, 7); }

/** Soma meses a 'YYYY-MM'. */
export function addMonthsYm(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
}

/** Soma meses a uma data mantendo o dia (limitado ao fim do mês). Usa o dia original para não "encolher". */
export function addMonthsDate(dateStr, n) {
  const { y, m, d } = parseYmd(dateStr);
  const [ny, nm] = addMonthsYm(`${y}-${pad(m)}`, n).split('-').map(Number);
  return ymd(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

// ---------- Cartões e faturas ----------
// A fatura é identificada pelo mês de FECHAMENTO ('YYYY-MM').

/** Data de fechamento da fatura do mês ym. */
export function closingDate(card, ym) {
  const [y, m] = ym.split('-').map(Number);
  return ymd(y, m, Math.min(card.closing_day, daysInMonth(y, m)));
}

/** Data de vencimento: se o dia de vencimento for depois do fechamento, vence no mesmo mês; senão, no mês seguinte. */
export function dueDate(card, ym) {
  const dueYm = card.due_day > card.closing_day ? ym : addMonthsYm(ym, 1);
  const [y, m] = dueYm.split('-').map(Number);
  return ymd(y, m, Math.min(card.due_day, daysInMonth(y, m)));
}

/**
 * Fatura em que cai uma compra feita em purchaseDate.
 * Compras ANTES do dia de fechamento entram na fatura do mês; a partir do dia de
 * fechamento (inclusive) vão para a fatura seguinte — é o "melhor dia de compra".
 */
export function invoiceMonthFor(card, purchaseDate) {
  const ym = monthOf(purchaseDate);
  return purchaseDate < closingDate(card, ym) ? ym : addMonthsYm(ym, 1);
}

/**
 * Data sugerida para um lançamento novo na fatura ym.
 * A fatura recebe compras de [fechamento anterior, fechamento dela). Se hoje estiver
 * nesse período, usa hoje; fatura passada → véspera do fechamento; fatura futura → 1º dia do período.
 */
export function invoiceDateFor(card, ym, today = todayStr()) {
  const start = closingDate(card, addMonthsYm(ym, -1));
  const end = closingDate(card, ym);
  if (today < start) return start;
  if (today < end) return today;
  const { y, m, d } = parseYmd(end);
  const prev = new Date(Date.UTC(y, m - 1, d - 1));
  return ymd(prev.getUTCFullYear(), prev.getUTCMonth() + 1, prev.getUTCDate());
}

/**
 * Gera os lançamentos de uma compra/lançamento, com parcelas (cartão) ou repetição mensal.
 * base: { type, amount, date, description, category_id, account_id, card_id, ... }
 * opts: { installments = 1, repeatMonths = 1, card, newId, today }
 */
/**
 * Faturas que podem ser escolhidas num lançamento no cartão: as duas anteriores, a da data
 * (padrão) e a seguinte; mais a fatura atual do lançamento, se estiver fora disso (edição).
 * Cada item: { ym, closing, due, isDefault, isOpen } — isOpen = fatura aberta hoje.
 */
export function invoiceChoices(card, date, current = null, today = todayStr()) {
  const base = invoiceMonthFor(card, date), open = invoiceMonthFor(card, today);
  const set = new Set([-2, -1, 0, 1].map((i) => addMonthsYm(base, i)));
  if (current) set.add(current);
  return [...set].sort().map((ym) => ({ ym, closing: closingDate(card, ym), due: dueDate(card, ym), isDefault: ym === base, isOpen: ym === open }));
}

// invoiceMonth (opcional): fatura escolhida à mão para o 1º lançamento; os seguintes vão nas faturas seguintes.
export function buildTransactions(base, { installments = 1, repeatMonths = 1, card = null, newId, today, invoiceMonth = null }) {
  if (!Number.isInteger(base.amount) || base.amount <= 0) throw new Error('Informe um valor maior que zero');
  const t = today ?? todayStr();
  const out = [];
  if (installments > 1) {
    if (!card) throw new Error('Parcelamento só no cartão');
    const parts = splitCents(base.amount, installments);
    const group = newId();
    const firstInvoice = invoiceMonth || invoiceMonthFor(card, base.date);
    parts.forEach((amount, i) => {
      out.push({
        ...base, id: newId(), amount,
        date: addMonthsDate(base.date, i),
        invoice_month: addMonthsYm(firstInvoice, i),
        installment_group: group, installment_no: i + 1, installment_total: installments,
        paid: true,
      });
    });
    return out;
  }
  const n = Math.max(1, repeatMonths);
  const group = n > 1 ? newId() : null;
  for (let i = 0; i < n; i++) {
    const date = addMonthsDate(base.date, i);
    const tx = { ...base, id: newId(), date, recurrence_group: group };
    if (card) { tx.invoice_month = invoiceMonth ? addMonthsYm(invoiceMonth, i) : invoiceMonthFor(card, date); tx.paid = true; }
    else if (base.paid === undefined || i > 0) tx.paid = date <= t;
    out.push(tx);
  }
  return out;
}

const alive = (r) => !r.deleted_at;

/** Resumo de uma fatura. */
export function invoiceSummary(card, ym, transactions, today = todayStr()) {
  let total = 0, paidAmount = 0;
  const items = [];
  for (const tx of transactions) {
    if (!alive(tx) || tx.card_id !== card.id || tx.invoice_month !== ym) continue;
    if (tx.type === 'expense') { total += tx.amount; items.push(tx); }
    else if (tx.type === 'income') { total -= tx.amount; items.push(tx); } // estorno/crédito no cartão
    else if (tx.type === 'card_payment') paidAmount += tx.amount;
  }
  const closing = closingDate(card, ym);
  const due = dueDate(card, ym);
  let status = today < closing ? 'aberta' : 'fechada';
  if (total > 0 && paidAmount >= total) status = 'paga';
  else if (status === 'fechada' && today > due && paidAmount < total) status = 'atrasada';
  return { ym, total, paid: paidAmount, remaining: Math.max(0, total - paidAmount), closing, due, status, items };
}

/** Limite usado = compras no cartão − créditos − pagamentos. Calculado, nunca gravado. */
export function cardLimitUsed(card, transactions) {
  let used = 0;
  for (const tx of transactions) {
    if (!alive(tx) || tx.card_id !== card.id) continue;
    if (tx.type === 'expense') used += tx.amount;
    else if (tx.type === 'income' || tx.type === 'card_payment') used -= tx.amount;
  }
  return Math.max(0, used);
}

// ---------- Contas ----------

/** Efeito de um lançamento no saldo de uma conta (em centavos). Despesa no cartão não mexe na conta. */
export function effectOnAccount(tx, accountId) {
  if (!alive(tx) || !tx.paid) return 0;
  if (tx.type === 'transfer') {
    let e = 0;
    if (tx.account_id === accountId) e -= tx.amount;
    if (tx.to_account_id === accountId) e += tx.amount;
    return e;
  }
  if (tx.card_id && tx.type !== 'card_payment') return 0;
  if (tx.account_id !== accountId) return 0;
  if (tx.type === 'income') return tx.amount;
  if (tx.type === 'expense' || tx.type === 'card_payment') return -tx.amount;
  return 0;
}

export function accountBalance(account, transactions) {
  return transactions.reduce((s, tx) => s + effectOnAccount(tx, account.id), account.initial_balance || 0);
}

/** Último dia de um mês 'YYYY-MM'. */
export function monthEnd(ym) {
  const [y, m] = ym.split('-').map(Number);
  return ymd(y, m, daysInMonth(y, m));
}

/** Fatura (invoice_month) do cartão que VENCE no mês ym, ou null. */
export function invoiceDueIn(card, ym) {
  for (const inv of [ym, addMonthsYm(ym, -1)]) if (monthOf(dueDate(card, inv)) === ym) return inv;
  return null;
}

/**
 * Saldo atual (só o que já foi pago/recebido) e saldo previsto até endDate:
 * + receitas pendentes − despesas pendentes (fora do cartão, com data até endDate, atrasadas incluídas)
 * − o que falta pagar das faturas que vencem até endDate (atrasadas incluídas).
 * Transferências pendentes entre contas não mudam o total.
 */
export function projectedBalance({ accounts, cards, transactions, endDate, today = todayStr() }) {
  const current = accounts.reduce((s, a) => s + accountBalance(a, transactions), 0);
  let toReceive = 0, toPay = 0, invoices = 0;
  for (const tx of transactions) {
    if (!alive(tx) || tx.paid || tx.card_id || tx.date > endDate) continue;
    if (tx.type === 'income') toReceive += tx.amount;
    else if (tx.type === 'expense') toPay += tx.amount;
  }
  for (const card of cards) {
    const months = new Set(transactions.filter((t) => alive(t) && t.card_id === card.id && t.invoice_month).map((t) => t.invoice_month));
    for (const ym of months) {
      if (dueDate(card, ym) > endDate) continue;
      invoices += invoiceSummary(card, ym, transactions, today).remaining;
    }
  }
  return { current, toReceive, toPay, invoices, predicted: current + toReceive - toPay - invoices };
}

// ---------- Memória de descrições ----------
const normText = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/**
 * Sugestões para o campo Descrição: descrições já usadas no mesmo tipo (despesa/receita),
 * sem repetir, das mais recentes para as mais antigas, cada uma com a categoria da última vez.
 * Com texto digitado: só as que contêm o texto (sem acento/maiúscula), as que começam com ele primeiro.
 */
export function descriptionSuggestions(transactions, { type, query = '', limit = 5 } = {}) {
  const q = normText(query);
  const recent = transactions.filter((t) => alive(t) && t.type === type && t.type !== 'transfer' && normText(t.description))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created_at || '').localeCompare(a.created_at || ''));
  const seen = new Set(), starts = [], contains = [];
  for (const t of recent) {
    const k = normText(t.description);
    if (seen.has(k)) continue;
    seen.add(k);
    if (q && !k.includes(q)) continue;
    (q && !k.startsWith(q) ? contains : starts).push({ description: t.description.trim(), category_id: t.category_id || null });
  }
  return starts.concat(contains).slice(0, limit);
}

/** Categoria usada da última vez com exatamente essa descrição (sem acento/maiúscula), ou null. */
export function categoryForDescription(transactions, type, description) {
  const k = normText(description);
  if (!k) return null;
  const hit = descriptionSuggestions(transactions, { type, query: description, limit: 50 }).find((s) => normText(s.description) === k);
  return hit?.category_id || null;
}

// ---------- Relatórios ----------
// Transferências e pagamentos de fatura NÃO contam como receita/despesa (a despesa já foi contada na compra).

/**
 * Mês em que o lançamento conta (regime de caixa): compra/estorno no cartão conta no mês
 * em que a fatura vence, não no mês da compra. Sem o cartão (ou sem fatura), vale a data.
 */
export function txMonth(tx, cards = []) {
  if (tx.card_id && tx.invoice_month && tx.type !== 'card_payment') {
    const card = cards.find((c) => c.id === tx.card_id);
    if (card) return monthOf(dueDate(card, tx.invoice_month));
  }
  return monthOf(tx.date);
}

export function monthTotals(transactions, ym, cards = []) {
  let income = 0, expense = 0;
  for (const tx of transactions) {
    if (!alive(tx) || txMonth(tx, cards) !== ym) continue;
    if (tx.type === 'income' && !tx.card_id) income += tx.amount;
    else if (tx.type === 'expense') expense += tx.amount;
    else if (tx.type === 'income' && tx.card_id) expense -= tx.amount; // estorno reduz despesa
  }
  return { income, expense, result: income - expense };
}

export function byCategory(transactions, ym, type = 'expense', cards = []) {
  const map = new Map();
  for (const tx of transactions) {
    if (!alive(tx) || txMonth(tx, cards) !== ym || tx.type !== type) continue;
    if (type === 'income' && tx.card_id) continue;
    const k = tx.category_id || null;
    map.set(k, (map.get(k) || 0) + tx.amount);
  }
  return [...map.entries()].map(([category_id, total]) => ({ category_id, total })).sort((a, b) => b.total - a.total);
}

export function monthlyEvolution(transactions, endYm, months = 6, cards = []) {
  const out = [];
  for (let i = months - 1; i >= 0; i--) {
    const ym = addMonthsYm(endYm, -i);
    out.push({ ym, ...monthTotals(transactions, ym, cards) });
  }
  return out;
}

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV com ";" e vírgula decimal (abre direto no Excel em português). */
export function toCSV(transactions, lookups) {
  const typeName = { income: 'Receita', expense: 'Despesa', transfer: 'Transferência', card_payment: 'Pagamento de fatura' };
  const head = ['Data', 'Tipo', 'Descrição', 'Categoria', 'Conta/Cartão', 'Valor', 'Parcela', 'Pago'];
  const rows = transactions.filter(alive).sort((a, b) => a.date.localeCompare(b.date)).map((tx) => {
    const signed = tx.type === 'income' ? tx.amount : -tx.amount;
    const where = tx.card_id ? lookups.card(tx.card_id) : lookups.account(tx.account_id);
    return [
      tx.date.split('-').reverse().join('/'), typeName[tx.type] || tx.type, tx.description,
      lookups.category(tx.category_id), where,
      formatBRL(signed).replace('R$ ', ''),
      tx.installment_total > 1 ? `${tx.installment_no}/${tx.installment_total}` : '',
      tx.paid ? 'Sim' : 'Não',
    ];
  });
  return [head, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n');
}

// ---------- Objetivos ----------
// Movimentos ficam em goal_entries (kind 'deposit' | 'withdraw', amount > 0).
// Se o movimento passou por uma conta, transaction_id aponta para o lançamento (despesa no aporte,
// receita na retirada) e o valor/validade do lançamento é que vale: excluir o lançamento tira do objetivo.

/** Valor de um movimento considerando o lançamento ligado (0 se o lançamento foi excluído). */
function entryValue(entry, txById) {
  if (!alive(entry)) return 0;
  let amount = entry.amount;
  if (entry.transaction_id && txById.has(entry.transaction_id)) {
    const tx = txById.get(entry.transaction_id);
    if (!alive(tx)) return 0;
    amount = tx.amount;
  }
  return entry.kind === 'withdraw' ? -amount : amount;
}

/** Quanto já foi guardado no objetivo, em centavos. */
export function goalSaved(goal, entries, transactions = []) {
  const txById = new Map(transactions.map((t) => [t.id, t]));
  return entries.filter((e) => e.goal_id === goal.id).reduce((s, e) => s + entryValue(e, txById), 0);
}

/** Meses inteiros de fromDate até deadline, contando o mês atual (mínimo 1). */
function monthsUntil(fromDate, deadline) {
  const a = parseYmd(fromDate), b = parseYmd(deadline);
  return Math.max(1, (b.y - a.y) * 12 + (b.m - a.m) + 1);
}

/** Ordem dos objetivos: prazo mais próximo primeiro; sem prazo no fim; empate por nome. */
export function sortGoals(goals) {
  return [...goals].sort((a, b) => (a.deadline ? 0 : 1) - (b.deadline ? 0 : 1)
    || (a.deadline || '').localeCompare(b.deadline || '') || (a.name || '').localeCompare(b.name || ''));
}

/**
 * Somatório dos objetivos: { count, target, saved, remaining, pct }.
 * remaining soma o que falta em cada um (o que sobra num objetivo não abate a falta de outro);
 * pct = parte das metas já coberta.
 */
export function goalsSummary(goals, entries, transactions = [], today = todayStr()) {
  let target = 0, saved = 0, remaining = 0;
  for (const g of goals) {
    const p = goalProgress(g, entries, transactions, today);
    target += p.target; saved += p.saved; remaining += p.remaining;
  }
  const pct = target > 0 ? Math.min(100, Math.max(0, Math.floor(((target - remaining) / target) * 100))) : 0;
  return { count: goals.length, target, saved, remaining, pct };
}

/** Progresso: { saved, target, remaining, pct (0..100), done, perMonth, monthsLeft, late }. */
export function goalProgress(goal, entries, transactions = [], today = todayStr()) {
  const saved = goalSaved(goal, entries, transactions);
  const target = goal.target_amount || 0;
  const remaining = Math.max(0, target - saved);
  const pct = target > 0 ? Math.min(100, Math.max(0, Math.floor((saved / target) * 100))) : 0;
  const done = target > 0 && saved >= target;
  let perMonth = null, monthsLeft = null, late = false;
  if (goal.deadline && !done) {
    late = goal.deadline < today;
    monthsLeft = late ? 0 : monthsUntil(today, goal.deadline);
    perMonth = late ? remaining : Math.ceil(remaining / monthsLeft);
  }
  return { saved, target, remaining, pct, done, perMonth, monthsLeft, late };
}

/** Histórico de um objetivo (mais recente primeiro), com o valor efetivo de cada movimento. */
export function goalHistory(goal, entries, transactions = []) {
  const txById = new Map(transactions.map((t) => [t.id, t]));
  return entries.filter((e) => e.goal_id === goal.id && alive(e))
    .map((e) => ({ ...e, value: entryValue(e, txById) }))
    .filter((e) => e.value !== 0)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || '').localeCompare(a.created_at || ''));
}

/**
 * Monta um movimento do objetivo e, se houver conta, o lançamento ligado.
 * mov: { kind, amount, date, notes, account_id?, category_id? } → { entry, tx | null }
 * O aporte por conta vira DESPESA (conta nos relatórios); a retirada para conta vira RECEITA.
 */
export function buildGoalEntry(goal, mov, { newId, saved = 0, today = todayStr() }) {
  if (!Number.isInteger(mov.amount) || mov.amount <= 0) throw new Error('Informe um valor maior que zero');
  if (!['deposit', 'withdraw'].includes(mov.kind)) throw new Error('Movimento inválido');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(mov.date || '')) throw new Error('Informe a data');
  if (mov.kind === 'withdraw' && mov.amount > saved) throw new Error('Valor maior que o guardado no objetivo');
  const entry = {
    id: newId(), goal_id: goal.id, kind: mov.kind, amount: mov.amount, date: mov.date,
    notes: mov.notes || null, transaction_id: null,
  };
  let tx = null;
  if (mov.account_id) {
    const dep = mov.kind === 'deposit';
    tx = {
      id: newId(), type: dep ? 'expense' : 'income', amount: mov.amount, date: mov.date,
      description: `${dep ? 'Objetivo' : 'Resgate'}: ${goal.name}`, notes: mov.notes || null,
      account_id: mov.account_id, to_account_id: null, card_id: null, invoice_month: null,
      category_id: mov.category_id || null, paid: mov.date <= today,
      installment_group: null, installment_no: null, installment_total: null, recurrence_group: null,
    };
    entry.transaction_id = tx.id;
  }
  return { entry, tx };
}

// ---------- Categorias padrão ----------

export const DEFAULT_CATEGORIES = [
  ['expense', 'Alimentação', '🍽️', '#e8833a'],
  ['expense', 'Mercado', '🛒', '#d4a017'],
  ['expense', 'Moradia', '🏠', '#7a5c3e'],
  ['expense', 'Transporte', '🚗', '#3a78e8'],
  ['expense', 'Saúde', '💊', '#e04f5f'],
  ['expense', 'Educação', '📚', '#6b5bd6'],
  ['expense', 'Lazer', '🎉', '#d14fb0'],
  ['expense', 'Compras', '🛍️', '#2aa198'],
  ['expense', 'Assinaturas', '📺', '#8a8f98'],
  ['expense', 'Contas e serviços', '💡', '#e0b04f'],
  ['expense', 'Outros', '📦', '#9aa0a6'],
  ['income', 'Salário', '💼', '#1f9d55'],
  ['income', 'Freelance', '🧾', '#38b26b'],
  ['income', 'Rendimentos', '📈', '#2f855a'],
  ['income', 'Outras receitas', '💰', '#68a35b'],
];
