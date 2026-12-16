import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/core.js';

let seq = 0;
const newId = () => `id${++seq}`;
const card = { id: 'c1', closing_day: 5, due_day: 12, limit: 500000 };
const cardLate = { id: 'c2', closing_day: 28, due_day: 7 }; // vence no mês seguinte

test('parseBRL converte texto em centavos inteiros', () => {
  assert.equal(C.parseBRL('1.234,56'), 123456);
  assert.equal(C.parseBRL('R$ 10'), 1000);
  assert.equal(C.parseBRL('12,5'), 1250);
  assert.equal(C.parseBRL('0,01'), 1);
  assert.equal(C.parseBRL(''), 0);
  assert.equal(C.parseBRL('-3,00'), -300);
  assert.throws(() => C.parseBRL('abc'));
  assert.throws(() => C.parseBRL('1,234'));
  assert.throws(() => C.parseBRL(1.5));
});

test('formatBRL', () => {
  assert.equal(C.formatBRL(123456), 'R$ 1.234,56');
  assert.equal(C.formatBRL(-5), '-R$ 0,05');
  assert.equal(C.formatBRL(100000000), 'R$ 1.000.000,00');
  assert.equal(C.formatBRL(100, { sign: true }), '+R$ 1,00');
});

test('0,1 + 0,2 em centavos não tem erro de ponto flutuante', () => {
  assert.equal(C.parseBRL('0,10') + C.parseBRL('0,20'), C.parseBRL('0,30'));
});

test('splitCents: soma exata e sobra na 1ª parcela', () => {
  assert.deepEqual(C.splitCents(10000, 3), [3334, 3333, 3333]);
  const parts = C.splitCents(99999, 7);
  assert.equal(parts.reduce((a, b) => a + b, 0), 99999);
  assert.throws(() => C.splitCents(100, 0));
});

test('datas: soma de meses com fim de mês', () => {
  assert.equal(C.addMonthsYm('2026-11', 3), '2027-02');
  assert.equal(C.addMonthsYm('2026-01', -1), '2025-12');
  assert.equal(C.addMonthsDate('2026-01-31', 1), '2026-02-28');
  assert.equal(C.addMonthsDate('2026-01-31', 2), '2026-03-31');
  assert.equal(C.addMonthsDate('2027-12-31', 2), '2028-02-29'); // bissexto
});

test('fatura: compra antes do fechamento fica no mês; no dia do fechamento ou depois vai para a próxima', () => {
  assert.equal(C.invoiceMonthFor(card, '2026-12-04'), '2026-12');
  assert.equal(C.invoiceMonthFor(card, '2026-12-05'), '2027-01');
  assert.equal(C.invoiceMonthFor(card, '2026-12-31'), '2027-01');
});

test('fatura: fechamento no dia 31 em fevereiro usa o último dia do mês', () => {
  const c = { id: 'x', closing_day: 31, due_day: 10 };
  assert.equal(C.closingDate(c, '2027-02'), '2027-02-28');
  assert.equal(C.invoiceMonthFor(c, '2027-02-27'), '2027-02');
  assert.equal(C.invoiceMonthFor(c, '2027-02-28'), '2027-03');
});

test('fatura que vence no mês e fim do mês', () => {
  assert.equal(C.monthEnd('2027-02'), '2027-02-28');
  assert.equal(C.invoiceDueIn(card, '2026-12'), '2026-12');      // fecha 5, vence 12: mesmo mês
  assert.equal(C.invoiceDueIn(cardLate, '2026-12'), '2026-11');  // fecha 28, vence 7: mês seguinte
});

test('saldo previsto: atual fixo; previsto desconta pendentes e faturas até a data', () => {
  const acc = { id: 'a1', initial_balance: 100000 };
  const c6 = { id: 'k6', closing_day: 14, due_day: 20 };
  const txs = [
    { id: 't1', type: 'income', amount: 50000, date: '2026-12-01', account_id: 'a1', paid: true },
    { id: 't2', type: 'expense', amount: 20000, date: '2026-12-10', account_id: 'a1', paid: false },   // a pagar em dez
    { id: 't3', type: 'income', amount: 30000, date: '2026-12-15', account_id: 'a1', paid: false },    // a receber em dez
    { id: 't4', type: 'expense', amount: 99000, date: '2027-01-10', account_id: 'a1', paid: false },   // só em jan
    { id: 't5', type: 'expense', amount: 5000, date: '2026-11-20', account_id: 'a1', paid: false },    // atrasada
    { id: 't6', type: 'expense', amount: 40000, date: '2026-12-02', card_id: 'k6', invoice_month: '2026-12', paid: true }, // vence 20/12
    { id: 't7', type: 'income', amount: 10000, date: '2026-12-03', card_id: 'k6', invoice_month: '2026-12', paid: true },  // estorno
    { id: 't8', type: 'expense', amount: 70000, date: '2026-12-20', card_id: 'k6', invoice_month: '2027-01', paid: true }, // vence 20/01
    { id: 't9', type: 'card_payment', amount: 10000, date: '2026-12-04', card_id: 'k6', invoice_month: '2026-12', account_id: 'a1', paid: true },
    { id: 'tx', type: 'expense', amount: 1, date: '2026-12-11', account_id: 'a1', paid: false, deleted_at: 'x' },
  ];
  const dez = C.projectedBalance({ accounts: [acc], cards: [c6], transactions: txs, endDate: '2026-12-31', today: '2026-12-04' });
  assert.equal(dez.current, 140000);                 // 1000 + 500 − 100 do pagamento parcial da fatura
  assert.deepEqual([dez.toReceive, dez.toPay, dez.invoices], [30000, 25000, 20000]); // fatura: 400 − 100 estorno − 100 pago
  assert.equal(dez.predicted, 125000);
  const jan = C.projectedBalance({ accounts: [acc], cards: [c6], transactions: txs, endDate: '2027-01-31', today: '2026-12-04' });
  assert.equal(jan.current, 140000, 'saldo atual não depende do mês');
  assert.equal(jan.predicted, 125000 - 99000 - 70000);
});

test('objetivo: aporte de fora não cria lançamento; aporte de conta vira despesa e conta no mês', () => {
  const g = { id: 'g1', name: 'Viagem', target_amount: 1000000 };
  const fora = C.buildGoalEntry(g, { kind: 'deposit', amount: 200000, date: '2026-12-01' }, { newId, today: '2026-12-01' });
  assert.equal(fora.tx, null);
  assert.equal(fora.entry.transaction_id, null);
  const conta = C.buildGoalEntry(g, { kind: 'deposit', amount: 50000, date: '2026-12-01', account_id: 'a1', category_id: 'k1' }, { newId, today: '2026-12-01' });
  assert.equal(conta.tx.type, 'expense');
  assert.equal(conta.tx.account_id, 'a1');
  assert.equal(conta.tx.paid, true);
  assert.equal(conta.entry.transaction_id, conta.tx.id);
  assert.equal(C.monthTotals([conta.tx], '2026-12').expense, 50000);
  const acc = { id: 'a1', initial_balance: 100000 };
  assert.equal(C.accountBalance(acc, [conta.tx]), 50000);
  const p = C.goalProgress(g, [fora.entry, conta.entry], [conta.tx], '2026-12-01');
  assert.deepEqual([p.saved, p.remaining, p.pct, p.done], [250000, 750000, 25, false]);
});

test('objetivo: retirada diminui, não passa do guardado e pode voltar como receita', () => {
  const g = { id: 'g2', name: 'Reserva', target_amount: 100000 };
  const dep = C.buildGoalEntry(g, { kind: 'deposit', amount: 30000, date: '2026-12-01' }, { newId });
  assert.throws(() => C.buildGoalEntry(g, { kind: 'withdraw', amount: 30001, date: '2026-12-02' }, { newId, saved: 30000 }), /maior que o guardado/);
  const ret = C.buildGoalEntry(g, { kind: 'withdraw', amount: 10000, date: '2026-12-02', account_id: 'a1' }, { newId, saved: 30000 });
  assert.equal(ret.tx.type, 'income');
  assert.equal(C.goalSaved(g, [dep.entry, ret.entry], [ret.tx]), 20000);
  assert.throws(() => C.buildGoalEntry(g, { kind: 'deposit', amount: 0, date: '2026-12-01' }, { newId }), /maior que zero/);
});

test('objetivo: excluir ou editar o lançamento ligado reflete no objetivo', () => {
  const g = { id: 'g3', name: 'Carro', target_amount: 100000 };
  const { entry, tx } = C.buildGoalEntry(g, { kind: 'deposit', amount: 40000, date: '2026-12-01', account_id: 'a1' }, { newId });
  assert.equal(C.goalSaved(g, [entry], [{ ...tx, amount: 45000 }]), 45000);
  assert.equal(C.goalSaved(g, [entry], [{ ...tx, deleted_at: '2026-12-02T00:00:00Z' }]), 0);
  assert.equal(C.goalHistory(g, [entry], [{ ...tx, deleted_at: 'x' }]).length, 0);
  assert.equal(C.goalSaved(g, [{ ...entry, deleted_at: 'x' }], [tx]), 0);
});

test('objetivo: prazo calcula quanto guardar por mês; meta batida fica concluída', () => {
  const g = { id: 'g4', name: 'Notebook', target_amount: 120000, deadline: '2027-05-20' };
  const e = { id: 'e1', goal_id: 'g4', kind: 'deposit', amount: 20000, date: '2026-12-01' };
  const p = C.goalProgress(g, [e], [], '2026-12-10'); // dez a mai = 6 meses, faltam 1.000,00
  assert.deepEqual([p.monthsLeft, p.perMonth, p.late], [6, 16667, false]);
  const atrasado = C.goalProgress(g, [e], [], '2027-06-01');
  assert.deepEqual([atrasado.late, atrasado.perMonth], [true, 100000]);
  const cheio = C.goalProgress(g, [{ ...e, amount: 130000 }], [], '2026-12-10');
  assert.deepEqual([cheio.done, cheio.pct, cheio.remaining, cheio.perMonth], [true, 100, 0, null]);
});

test('data sugerida para lançar numa fatura sempre cai nessa fatura', () => {
  // card fecha dia 5: fatura 2026-12 recebe compras de 05/11 a 04/12
  assert.equal(C.invoiceDateFor(card, '2026-12', '2026-12-01'), '2026-12-01'); // fatura atual → hoje
  assert.equal(C.invoiceDateFor(card, '2027-01', '2026-12-01'), '2026-12-05'); // futura → 1º dia do período
  assert.equal(C.invoiceDateFor(card, '2026-11', '2026-12-01'), '2026-11-04'); // passada → véspera do fechamento
  const c1 = { id: 'd1', closing_day: 1, due_day: 10 };
  assert.equal(C.invoiceDateFor(c1, '2027-03', '2027-05-10'), '2027-02-28'); // véspera atravessa o mês
  const c31 = { id: 'd31', closing_day: 31, due_day: 10 };
  for (const [ym, hoje] of [['2027-03', '2027-01-15'], ['2027-02', '2027-02-10'], ['2027-02', '2027-06-01'], ['2027-03', '2027-02-28']]) {
    assert.equal(C.invoiceMonthFor(c31, C.invoiceDateFor(c31, ym, hoje)), ym);
  }
});

test('vencimento no mesmo mês ou no seguinte', () => {
  assert.equal(C.dueDate(card, '2026-12'), '2026-12-12');
  assert.equal(C.dueDate(cardLate, '2026-12'), '2027-01-07');
});

test('compra parcelada em 3x gera 3 lançamentos em faturas seguidas', () => {
  const txs = C.buildTransactions(
    { type: 'expense', amount: 10000, date: '2026-12-10', description: 'TV', card_id: 'c1' },
    { installments: 3, card, newId, today: '2026-12-10' });
  assert.equal(txs.length, 3);
  assert.deepEqual(txs.map((t) => t.invoice_month), ['2027-01', '2027-02', '2027-03']);
  assert.deepEqual(txs.map((t) => t.amount), [3334, 3333, 3333]);
  assert.ok(txs.every((t) => t.installment_group === txs[0].installment_group));
  assert.deepEqual(txs.map((t) => t.installment_no), [1, 2, 3]);
});

test('parcelamento fora do cartão é recusado; valor zero é recusado', () => {
  assert.throws(() => C.buildTransactions({ type: 'expense', amount: 100, date: '2026-12-01' }, { installments: 2, newId }));
  assert.throws(() => C.buildTransactions({ type: 'expense', amount: 0, date: '2026-12-01' }, { newId }));
});

test('repetição mensal: futuros ficam pendentes', () => {
  const txs = C.buildTransactions(
    { type: 'expense', amount: 5000, date: '2026-12-01', account_id: 'a1', paid: true },
    { repeatMonths: 3, newId, today: '2026-12-01' });
  assert.deepEqual(txs.map((t) => t.date), ['2026-12-01', '2027-01-01', '2027-02-01']);
  assert.deepEqual(txs.map((t) => t.paid), [true, false, false]);
});

test('saldo: despesa no cartão não reduz conta; pagamento da fatura reduz', () => {
  const acc = { id: 'a1', initial_balance: 100000 };
  const txs = [
    { type: 'income', amount: 50000, account_id: 'a1', paid: true, date: '2026-12-01' },
    { type: 'expense', amount: 2000, account_id: 'a1', paid: true, date: '2026-12-02' },
    { type: 'expense', amount: 9999, account_id: 'a1', paid: false, date: '2026-12-20' }, // pendente
    { type: 'expense', amount: 30000, card_id: 'c1', paid: true, date: '2026-12-03', invoice_month: '2026-12' },
    { type: 'expense', amount: 7777, account_id: 'a1', paid: true, date: '2026-12-03', deleted_at: '2026-12-04' },
  ];
  assert.equal(C.accountBalance(acc, txs), 148000);
  txs.push({ type: 'card_payment', amount: 30000, account_id: 'a1', card_id: 'c1', invoice_month: '2026-12', paid: true, date: '2026-12-12' });
  assert.equal(C.accountBalance(acc, txs), 118000);
});

test('transferência mexe nas duas contas e não entra em receita/despesa', () => {
  const a = { id: 'a', initial_balance: 0 }, b = { id: 'b', initial_balance: 0 };
  const txs = [{ type: 'transfer', amount: 1500, account_id: 'a', to_account_id: 'b', paid: true, date: '2026-12-01' }];
  assert.equal(C.accountBalance(a, txs), -1500);
  assert.equal(C.accountBalance(b, txs), 1500);
  assert.deepEqual(C.monthTotals(txs, '2026-12'), { income: 0, expense: 0, result: 0 });
});

test('resumo da fatura e status', () => {
  const txs = [
    { type: 'expense', amount: 10000, card_id: 'c1', invoice_month: '2026-12', date: '2026-11-20' },
    { type: 'income', amount: 1000, card_id: 'c1', invoice_month: '2026-12', date: '2026-11-21' }, // estorno
    { type: 'expense', amount: 5000, card_id: 'c1', invoice_month: '2027-01', date: '2026-12-06' },
  ];
  assert.equal(C.invoiceSummary(card, '2026-12', txs, '2026-12-01').status, 'aberta');
  const s = C.invoiceSummary(card, '2026-12', txs, '2026-12-06');
  assert.equal(s.total, 9000);
  assert.equal(s.status, 'fechada');
  assert.equal(C.invoiceSummary(card, '2026-12', txs, '2026-12-13').status, 'atrasada');
  txs.push({ type: 'card_payment', amount: 9000, card_id: 'c1', account_id: 'a1', invoice_month: '2026-12', date: '2026-12-12' });
  assert.equal(C.invoiceSummary(card, '2026-12', txs, '2026-12-13').status, 'paga');
  assert.equal(C.cardLimitUsed(card, txs), 5000);
});

test('relatórios: pagamento de fatura não é despesa; compra no cartão é', () => {
  const txs = [
    { type: 'expense', amount: 3000, card_id: 'c1', category_id: 'food', date: '2026-12-02' },
    { type: 'expense', amount: 1000, account_id: 'a1', category_id: 'food', date: '2026-12-03' },
    { type: 'expense', amount: 500, account_id: 'a1', category_id: 'fun', date: '2026-12-03' },
    { type: 'card_payment', amount: 3000, account_id: 'a1', card_id: 'c1', date: '2026-12-12' },
    { type: 'income', amount: 10000, account_id: 'a1', date: '2026-12-05' },
  ];
  assert.deepEqual(C.monthTotals(txs, '2026-12'), { income: 10000, expense: 4500, result: 5500 });
  assert.deepEqual(C.byCategory(txs, '2026-12'), [{ category_id: 'food', total: 4000 }, { category_id: 'fun', total: 500 }]);
  const evo = C.monthlyEvolution(txs, '2026-12', 3);
  assert.deepEqual(evo.map((e) => e.ym), ['2026-10', '2026-11', '2026-12']);
});

test('memória da descrição: sugestões e categoria da última vez', () => {
  const txs = [
    { id: '1', type: 'expense', description: 'Mercado Extra', category_id: 'food', date: '2026-12-01' },
    { id: '2', type: 'expense', description: 'Padaria', category_id: 'food', date: '2026-12-10' },
    { id: '3', type: 'expense', description: 'mercado extra', category_id: 'casa', date: '2026-12-12' }, // mais recente: vale esta categoria
    { id: '4', type: 'expense', description: 'Supermercado', category_id: 'food', date: '2026-12-05' },
    { id: '5', type: 'income', description: 'Salário', category_id: 'sal', date: '2026-12-05' },
    { id: '6', type: 'expense', description: 'Farmácia', category_id: 'saude', date: '2026-12-15', deleted_at: '2026-12-15' },
    { id: '7', type: 'transfer', description: 'Transferência', date: '2026-12-16' },
    { id: '8', type: 'expense', description: '   ', date: '2026-12-16' },
  ];
  // sem texto: as mais recentes, sem repetir, sem excluídas/transferências/vazias
  assert.deepEqual(C.descriptionSuggestions(txs, { type: 'expense' }).map((x) => x.description), ['mercado extra', 'Padaria', 'Supermercado']);
  // com texto: ignora acento e maiúscula; as que começam com o texto vêm antes
  assert.deepEqual(C.descriptionSuggestions(txs, { type: 'expense', query: 'MERC' }).map((x) => x.description), ['mercado extra', 'Supermercado']);
  assert.deepEqual(C.descriptionSuggestions(txs, { type: 'income', query: 'salario' }).map((x) => x.category_id), ['sal']);
  assert.equal(C.descriptionSuggestions(txs, { type: 'expense', limit: 1 }).length, 1);
  assert.equal(C.categoryForDescription(txs, 'expense', 'Mercado Extra'), 'casa', 'categoria da última vez');
  assert.equal(C.categoryForDescription(txs, 'expense', 'Merc'), null, 'só com a descrição completa');
  assert.equal(C.categoryForDescription(txs, 'expense', 'farmacia'), null, 'excluída não conta');
});

test('escolha da fatura no lançamento do cartão', () => {
  // card: fecha dia 5, vence 12. Compra em 14/12 → fatura 2027-01 (padrão).
  const ch = C.invoiceChoices(card, '2026-12-14', null, '2026-12-14');
  assert.deepEqual(ch.map((x) => x.ym), ['2026-11', '2026-12', '2027-01', '2027-02']);
  assert.deepEqual(ch.filter((x) => x.isDefault).map((x) => x.ym), ['2027-01']);
  assert.deepEqual(ch.filter((x) => x.isOpen).map((x) => x.ym), ['2027-01']);
  assert.equal(ch[1].due, '2026-12-12'); assert.equal(ch[1].closing, '2026-12-05');
  // edição de um lançamento que está numa fatura fora da janela: ela continua na lista
  assert.ok(C.invoiceChoices(card, '2026-12-14', '2026-08', '2026-12-14').some((x) => x.ym === '2026-08'));
  let n = 0; const newId = () => 'id' + (++n);
  const base = { type: 'expense', amount: 9000, date: '2026-12-14', card_id: 'c1' };
  // à vista, fatura escolhida à mão
  assert.equal(C.buildTransactions(base, { card, newId, invoiceMonth: '2026-12' })[0].invoice_month, '2026-12');
  // parcelado: 1ª na escolhida, seguintes nas seguintes
  assert.deepEqual(C.buildTransactions(base, { installments: 3, card, newId, invoiceMonth: '2026-12' }).map((x) => x.invoice_month), ['2026-12', '2027-01', '2027-02']);
  // repetido: idem
  assert.deepEqual(C.buildTransactions(base, { repeatMonths: 2, card, newId, invoiceMonth: '2026-11' }).map((x) => x.invoice_month), ['2026-11', '2026-12']);
  // sem escolha: segue a data
  assert.equal(C.buildTransactions(base, { card, newId })[0].invoice_month, '2027-01');
});

test('objetivos: ordem por prazo (sem prazo no fim) e somatório', () => {
  const goals = [
    { id: 'g1', name: 'Carro', target_amount: 100000 },                        // sem prazo
    { id: 'g2', name: 'Viagem', target_amount: 50000, deadline: '2027-06-30' },
    { id: 'g3', name: 'Reserva', target_amount: 20000, deadline: '2027-01-31' },
    { id: 'g4', name: 'Bike', target_amount: 30000 },                          // sem prazo
    { id: 'g5', name: 'Curso', target_amount: 10000, deadline: '2027-01-31' }, // mesmo prazo: por nome
  ];
  assert.deepEqual(C.sortGoals(goals).map((g) => g.id), ['g5', 'g3', 'g2', 'g4', 'g1']);
  assert.equal(goals[0].id, 'g1', 'não altera a lista original');
  const e = (goal_id, kind, amount) => ({ id: goal_id + kind + amount, goal_id, kind, amount, date: '2026-12-01' });
  const entries = [e('g2', 'deposit', 20000), e('g3', 'deposit', 25000), e('g1', 'deposit', 10000), e('g1', 'withdraw', 4000)];
  const s = C.goalsSummary(goals, entries, [], '2026-12-05');
  assert.equal(s.count, 5);
  assert.equal(s.target, 210000);
  assert.equal(s.saved, 51000, 'soma o que foi guardado, inclusive o excedente');
  assert.equal(s.remaining, 94000 + 30000 + 30000 + 0 + 10000, 'falta por objetivo; excedente não abate outro');
  assert.equal(s.pct, Math.floor(((210000 - 164000) / 210000) * 100));
  assert.deepEqual(C.goalsSummary([], entries), { count: 0, target: 0, saved: 0, remaining: 0, pct: 0 });
});

test('compra no cartão conta no mês em que a fatura vence', () => {
  // card: fecha dia 5, vence dia 12 (mesmo mês); cardLate: fecha 28, vence 7 (mês seguinte)
  const buy = (c, date, amount, extra = {}) => ({ type: 'expense', amount, card_id: c.id, date, invoice_month: C.invoiceMonthFor(c, date), category_id: 'food', ...extra });
  const txs = [
    buy(card, '2026-12-03', 1000),            // fatura 2026-12, vence 12/12 → dezembro
    buy(card, '2026-12-20', 2000),            // fatura 2027-01, vence 12/01 → janeiro
    buy(cardLate, '2026-12-10', 4000),        // fatura 2026-12, vence 07/01 → janeiro
    { ...buy(card, '2026-12-21', 500), type: 'income' }, // estorno: segue a fatura → janeiro
    { type: 'expense', amount: 300, account_id: 'a1', category_id: 'fun', date: '2026-12-15' },
    { type: 'card_payment', amount: 1000, account_id: 'a1', card_id: 'c1', invoice_month: '2026-12', date: '2026-12-12' },
  ];
  const cards = [card, cardLate];
  assert.equal(C.txMonth(txs[0], cards), '2026-12');
  assert.equal(C.txMonth(txs[1], cards), '2027-01');
  assert.equal(C.txMonth(txs[2], cards), '2027-01');
  assert.equal(C.txMonth(txs[5], cards), '2026-12', 'pagamento usa a própria data');
  assert.equal(C.txMonth(txs[1], []), '2026-12', 'sem o cartão, vale a data da compra');
  assert.deepEqual(C.monthTotals(txs, '2026-12', cards), { income: 0, expense: 1300, result: -1300 });
  assert.deepEqual(C.monthTotals(txs, '2027-01', cards), { income: 0, expense: 5500, result: -5500 });
  assert.deepEqual(C.byCategory(txs, '2027-01', 'expense', cards), [{ category_id: 'food', total: 6000 }]);
  assert.deepEqual(C.monthlyEvolution(txs, '2027-01', 2, cards).map((e) => e.expense), [1300, 5500]);
});

test('CSV com ponto e vírgula e aspas', () => {
  const csv = C.toCSV(
    [{ type: 'expense', amount: 123456, date: '2026-12-01', description: 'Pão; leite "integral"', account_id: 'a1', paid: true }],
    { card: () => '', account: () => 'Nubank', category: () => 'Mercado' });
  const line = csv.split('\r\n')[1];
  assert.equal(line, '01/12/2026;Despesa;"Pão; leite ""integral""";Mercado;Nubank;-1.234,56;;Sim');
});
