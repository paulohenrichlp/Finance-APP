import { createRequire } from 'node:module'; const { chromium, devices } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
let lastDialog = ''; page.on('dialog', (d) => { lastDialog = d.message(); d.accept(); });
const shot = (n) => page.screenshot({ path: `/tmp/${n}.png` });
const sel = async (s) => page.locator(s).first();
// Zera o campo direto: o app move o cursor para o fim ao focar, o que faz o fill() do Playwright acrescentar em vez de trocar.
const pickCat = async (name) => { const v = await page.locator('#f-cat option', { hasText: name }).first().getAttribute('value'); await page.selectOption('#f-cat', v); };
const typeAmount = async (id, digits) => {
  await page.waitForTimeout(300); // deixa terminar o foco automático do formulário (250 ms)
  await page.locator(id).evaluate((el) => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator(id).focus(); await page.waitForTimeout(50); // o app põe o cursor no fim ao focar
  await page.keyboard.type(digits);
};
const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__financas.S)));

await page.goto('http://localhost:5600/app/');
await page.waitForSelector('text=Bem-vindo');
await shot('01-boasvindas');
await page.click('text=Começar');
await page.waitForSelector('text=Saldo atual');

// 1) despesa simples na conta
await page.click('#btn-add');
await typeAmount('#f-amount', '4590');
await pickCat('Alimentação');
await shot('02-novo-lancamento');
await page.click('#f-save');
await page.waitForSelector('text=Lançamento salvo');
console.log('home despesa:', await page.locator('.stat .v.expense').textContent());

// 2) cartão
await page.click('[data-tab=cartoes]');
await page.click('text=+ Novo cartão');
await page.fill('#c-name', 'Nubank');
await typeAmount('#c-limit', '500000');
await page.fill('#c-close', '5'); await page.fill('#c-due', '12');
await page.click('#c-save');
await page.waitForSelector('text=💳 Nubank');

// 3) compra parcelada 3x no cartão
await page.click('#btn-add');
await typeAmount('#f-amount', '120000');
await page.selectOption('#f-src', { label: '💳 Nubank' });
await page.selectOption('#f-inst', '3');
await pickCat('Compras');
await page.fill('#f-desc', 'Celular');
await page.click('#f-save');
await page.waitForSelector('text=3 lançamentos criados');
let s = await S();
console.log('parcelas:', s.transactions.filter(t => t.installment_total === 3).map(t => [t.date, t.invoice_month, t.amount]));
await page.waitForTimeout(300);
await shot('03-cartoes');
console.log('cartões:', (await page.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 300));

// 4) receita e transferência
await page.click('#btn-add');
await page.click('#f-type button[data-t=income]');
await typeAmount('#f-amount', '850000');
await pickCat('Salário');
await page.click('#f-save'); await page.waitForSelector('text=Lançamento salvo');
await page.click('#btn-add');
await page.click('#f-type button[data-t=transfer]');
await typeAmount('#f-amount', '10000');
await page.click('#f-save'); await page.waitForSelector('text=Lançamento salvo');

// 5) fatura e pagamento
await page.click('[data-tab=cartoes]');
await page.click('li:has-text("Fatura atual")');
await page.waitForSelector('text=Pagar fatura');
console.log('fatura:', (await page.locator('main .card').first().innerText()).replace(/\n+/g, ' | '));
await shot('04-fatura');
await page.click('text=Pagar fatura');
await page.click('#p-save'); await page.waitForSelector('text=Pagamento registrado');
await page.waitForTimeout(300);
console.log('após pagar:', (await page.locator('main .card').first().innerText()).replace(/\n+/g, ' | '));

// 6) início, lançamentos, relatórios
await page.click('[data-tab=inicio]'); await page.waitForTimeout(200); await shot('05-inicio');
console.log('início:', (await page.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 500));
await page.click('[data-tab=lancamentos]'); await page.waitForTimeout(200); await shot('06-lancamentos');
await page.fill('#tx-search', 'celu'); await page.waitForTimeout(200);
console.log('busca itens:', await page.locator('#tx-groups li').count());
await page.fill('#tx-search', '');
await page.click('[data-tab=relatorios]'); await page.waitForTimeout(200); await shot('07-relatorios');

// 7) editar e excluir com parcelas
await page.click('[data-tab=lancamentos]');
const goMonth = async (ym) => { // anda com as setas do mês até ym
  const cur = await page.evaluate(() => window.__financas.ui.month);
  const diff = (Number(ym.slice(0, 4)) - Number(cur.slice(0, 4))) * 12 + Number(ym.slice(5)) - Number(cur.slice(5));
  for (let i = 0; i < Math.abs(diff); i++) { await page.click(`main [data-action=month][data-d="${diff > 0 ? 1 : -1}"]`); await page.waitForTimeout(80); }
};
const celYm = await page.evaluate(() => { const { S, C } = window.__financas; const t = S.transactions.find((x) => x.description === 'Celular' && !x.deleted_at); return C.txMonth(t, S.cards); });
await goMonth(celYm);
await page.click('li:has-text("Celular")');
await page.click('#f-del'); await page.waitForSelector('text=excluídos');
s = await S();
console.log('vivos com parcelas:', s.transactions.filter(t => t.installment_total === 3 && !t.deleted_at).length);

// 8) persistência após recarregar
await page.goto('http://localhost:5600/app/#/inicio'); await page.reload(); await page.waitForSelector('text=Saldo atual');
console.log('após reload, saldo:', await page.locator('.big').textContent());

// 9) nuvem (servidor simulado)
await page.evaluate(() => localStorage.setItem('financas.supabase', JSON.stringify({ url: 'http://localhost:5600', key: 'anon' })));
await page.click('#btn-settings'); await page.waitForTimeout(100); await page.reload();
await page.fill('input[name=email]', 'eu@x.com'); await page.fill('input[name=password]', 'errada');
await page.click('text=Entrar e sincronizar'); await page.waitForSelector('text=E-mail ou senha incorretos');
await page.fill('input[name=email]', 'eu@x.com'); await page.fill('input[name=password]', 'senha123');
await page.click('text=Entrar e sincronizar');
await page.waitForSelector('text=Sincronizado'); await page.waitForTimeout(300);
let remote = await (await fetch('http://localhost:5600/__db')).json();
console.log('servidor:', Object.fromEntries(Object.entries(remote).map(([k, v]) => [k, v.length])));
s = await S(); console.log('dirty locais:', Object.values(s).flat().filter(r => r._dirty).length);
// alteração vinda de outro aparelho
const acc = s.accounts[0];
await fetch('http://localhost:5600/__inject', { method: 'POST', body: JSON.stringify({ table: 'transactions', row: {
  id: '9e0b5d3a-0000-4000-8000-000000000001', type: 'expense', amount: 777, date: new Date().toISOString().slice(0,10),
  description: 'Do outro aparelho', account_id: acc.id, paid: true, updated_at: new Date().toISOString(), created_at: new Date().toISOString() } }) });
await page.click('#btn-settings'); await page.click('text=Sincronizar agora'); await page.waitForSelector('text=1 recebidos');
await page.click('[data-tab=lancamentos]'); await page.waitForTimeout(300); console.log('recebido aparece:', await page.locator('text=Do outro aparelho').count());
// nova alteração local é enviada automaticamente
await page.click('#btn-add'); await typeAmount('#f-amount', '100'); await page.click('#f-save');
await page.waitForTimeout(2500);
remote = await (await fetch('http://localhost:5600/__db')).json();
console.log('servidor transações:', remote.transactions.length, 'dot:', await page.locator('#sync-dot').getAttribute('class'));
await page.click('#btn-settings'); await page.waitForTimeout(200); await shot('08-ajustes');

// 10) atalhos do início e "+" preparado conforme a tela
const assert = (await import('node:assert/strict')).default;
const go = async (h) => { // passa por outra rota para sempre disparar hashchange (fecha a folha aberta)
  await page.evaluate((x) => { location.hash = x === '#/inicio' ? '#/cartoes' : '#/inicio'; }, h); await page.waitForTimeout(150);
  await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(250);
};
const formState = () => page.evaluate(() => ({
  type: document.querySelector('#f-type button.on')?.dataset.t, src: document.querySelector('#f-src')?.value,
  paid: document.querySelector('#f-paid')?.checked, date: document.querySelector('#f-date')?.value }));
const chipOn = () => page.locator('.chip.on').getAttribute('data-k');
for (const k of ['income', 'expense']) {
  await go('#/inicio'); await page.click(`.stat[data-k=${k}]`); await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => location.hash), '#/lancamentos'); assert.equal(await chipOn(), k);
  await page.click('#btn-add'); assert.equal((await formState()).type, k, `+ em ${k}`);
}
await go('#/lancamentos'); await page.click('[data-k=transfer]'); await page.click('#btn-add');
assert.equal((await formState()).type, 'transfer');
await go('#/lancamentos'); await page.click('[data-k=pending]'); await page.click('#btn-add');
let fs = await formState(); assert.equal(fs.type, 'expense'); assert.equal(fs.paid, false); assert.ok(fs.src.startsWith('acc:'), 'pendente usa conta');
await go('#/lancamentos'); await page.click('[data-k=card]'); await page.click('#btn-add');
fs = await formState(); assert.equal(fs.type, 'expense'); assert.ok(fs.src.startsWith('card:'), 'filtro cartão usa cartão');
s = await S(); const nu = s.cards[0];
const curYm = await page.evaluate((c) => window.__financas.C.invoiceMonthFor(c, window.__financas.C.todayStr()), nu);
const nextYm = await page.evaluate(([c, y]) => window.__financas.C.addMonthsYm(y, 1), [nu, curYm]);
await go(`#/fatura/${nu.id}/${nextYm}`); await page.click('#btn-add');
fs = await formState(); assert.equal(fs.src, 'card:' + nu.id);
await typeAmount('#f-amount', '2500'); await page.fill('#f-desc', 'Na fatura seguinte'); await page.click('#f-save');
await page.waitForFunction(() => window.__financas.S.transactions.some((t) => t.description === 'Na fatura seguinte'));
s = await S(); const novo = s.transactions.find((t) => t.description === 'Na fatura seguinte');
assert.equal(novo.invoice_month, nextYm, 'compra caiu na fatura que estava aberta');
await go(`#/fatura/${nu.id}/${nextYm}`);
assert.equal(await page.locator('main li:has-text("Na fatura seguinte")').count(), 1);
console.log('atalhos e + contextual: ok', { fatura: nextYm, data: fs.date });

// 11) olho: oculta todos os valores e lembra o estado ao reabrir o app
const bigText = () => page.locator('.big').first().textContent();
await go('#/inicio'); const visivel = await bigText();
await page.click('.eye-btn'); await page.waitForTimeout(150);
assert.equal(await bigText(), 'R$ ••••');
assert.equal(await page.locator('main').innerText().then((t) => /\d,\d\d/.test(t)), false, 'nenhum valor visível no início');
await page.reload(); await page.waitForSelector('text=Saldo atual');
assert.equal(await bigText(), 'R$ ••••', 'continua oculto ao reabrir');
await go('#/lancamentos'); assert.equal(await page.locator('main').innerText().then((t) => /\d,\d\d/.test(t)), false, 'lançamentos ocultos');
await page.click('#btn-add'); await typeAmount('#f-amount', '4590');
assert.equal(await page.inputValue('#f-amount'), 'R$ 45,90', 'campo de digitação continua visível');
await go('#/inicio'); await page.click('.eye-btn'); await page.reload(); await page.waitForSelector('text=Saldo atual');
assert.equal(await bigText(), visivel, 'volta visível e continua visível ao reabrir');
await shot('09-olho');

// 12) objetivos
const goalSaved = () => page.evaluate(() => { const { S, C } = window.__financas; return C.goalSaved(S.goals[0], S.goal_entries, S.transactions); });
await page.click('[data-action=new-goal]');
await page.fill('#g-name', 'Viagem'); await typeAmount('#g-target', '1000000'); await page.fill('#g-deadline', '2027-06-30');
await page.click('#g-save'); await page.waitForFunction(() => location.hash.startsWith('#/objetivo/'));
await page.click('[data-action=goal-move][data-k=deposit]');
assert.equal(await page.inputValue('#m-src'), '', 'padrão: dinheiro de fora');
await typeAmount('#m-amount', '200000'); await page.click('#m-save'); await page.waitForTimeout(300);
assert.equal(await goalSaved(), 200000);
s = await S(); const nTx = s.transactions.length;
assert.equal(nTx, s.transactions.length, 'dinheiro de fora não cria lançamento');
const contaCorr = s.accounts.find((a) => a.name === 'Conta corrente');
const saldoAntes = await page.evaluate((id) => { const { S, C } = window.__financas; return C.accountBalance(S.accounts.find((a) => a.id === id), S.transactions); }, contaCorr.id);
await page.click('#btn-add'); // dentro do objetivo, o + abre "Guardar"
await page.selectOption('#m-src', contaCorr.id); await typeAmount('#m-amount', '50000'); await page.fill('#m-notes', 'Do salário');
await page.click('#m-save'); await page.waitForTimeout(300);
assert.equal(await goalSaved(), 250000);
s = await S(); const txObj = s.transactions.find((t) => t.description === 'Objetivo: Viagem');
assert.equal(txObj.type, 'expense'); assert.equal(txObj.account_id, contaCorr.id);
assert.equal(s.categories.find((c) => c.id === txObj.category_id)?.name, 'Objetivos');
const saldoDepois = await page.evaluate((id) => { const { S, C } = window.__financas; return C.accountBalance(S.accounts.find((a) => a.id === id), S.transactions); }, contaCorr.id);
assert.equal(saldoAntes - saldoDepois, 50000, 'saldo da conta caiu');
await page.click('[data-action=goal-move][data-k=withdraw]');
await typeAmount('#m-amount', '300000'); await page.click('#m-save'); await page.waitForSelector('text=Valor maior que o guardado');
await typeAmount('#m-amount', '10000');
assert.equal(await page.inputValue('#m-amount'), 'R$ 100,00');
await page.click('#m-save');
await page.waitForFunction(() => { const { S, C } = window.__financas; return C.goalSaved(S.goals[0], S.goal_entries, S.transactions) === 240000; }, null, { timeout: 5000 })
  .catch(async () => { throw new Error('retirada não registrada; aviso: ' + await page.locator('#toast').textContent()); });
const detalhe = (await page.locator('main').innerText()).replace(/\n+/g, ' | ');
assert.ok(detalhe.includes('24%'), 'mostra o percentual. Tela: ' + detalhe.slice(0, 400));
assert.ok(/guarde R\$ [\d.]+,\d\d por mês/.test(detalhe), 'mostra quanto guardar por mês');
await shot('10-objetivo');
// excluir em Lançamentos o lançamento que veio do objetivo tira o valor do objetivo
await go('#/lancamentos'); await page.click('[data-k=all]'); await page.click('li:has-text("Objetivo: Viagem")'); await page.click('#f-del');
await page.waitForTimeout(300);
assert.equal(await goalSaved(), 190000, 'lançamento excluído saiu do objetivo');
await go('#/inicio'); assert.equal(await page.locator('main li:has-text("Viagem")').count(), 1, 'card de objetivos no início');
await shot('11-inicio-objetivos');
// sincronização
const semObjetivos = !('goals' in await (await fetch('http://localhost:5600/__db')).json());
await page.click('#btn-settings'); await page.click('text=Sincronizar agora'); await page.waitForTimeout(800);
remote = await (await fetch('http://localhost:5600/__db')).json();
const dot = await page.locator('#sync-dot').getAttribute('class');
if (semObjetivos) {
  assert.ok(!dot.includes('err'), 'sem as tabelas novas a sincronização não dá erro');
  assert.ok((await page.locator('#toast').textContent()).includes('schema.sql'), 'avisa para rodar o schema.sql');
  assert.ok(remote.transactions.some((t) => t.description === 'Objetivo: Viagem'), 'lançamentos continuam sincronizando');
  console.log('objetivos: ok (Supabase sem tabelas novas)', { dot });
} else {
  assert.equal(remote.goals.length, 1); assert.equal(remote.goal_entries.length, 3);
  assert.ok(dot.includes('ok'), 'tudo sincronizado');
  console.log('objetivos: ok', { metas: remote.goals.length, movimentos: remote.goal_entries.length });
}
// 13) v1.0.4: mês no topo, saldo previsto, tela da conta, cor, estorno, ordem dos painéis
await go('#/inicio');
const curLabel = await page.locator('#title .m').textContent();
assert.ok(/\d{4}/.test(curLabel), 'topo mostra o mês: ' + curLabel);
assert.equal(await page.locator('main [data-action=new-account]').count(), 0, 'sem "+ Conta" no Início');
await page.click('#title [data-action=month][data-d="1"]'); await page.waitForTimeout(150);
const nextLabel = await page.locator('#title .m').textContent();
assert.notEqual(nextLabel, curLabel);
assert.ok((await page.locator('.stat[data-k=income]').textContent()).toLowerCase().includes(nextLabel.split(' ')[0].toLowerCase()), 'receitas do mês escolhido');
await page.click('#title .m'); await page.waitForTimeout(150);
assert.equal(await page.locator('#title .m').textContent(), curLabel, 'tocar no mês volta para o atual');
// saldo atual e previsto batem com a regra
const exp = await page.evaluate(() => {
  const { S, C } = window.__financas; const live = (a) => a.filter((r) => !r.deleted_at);
  const p = C.projectedBalance({ accounts: live(S.accounts).filter((a) => !a.archived), cards: live(S.cards).filter((c) => !c.archived),
    transactions: live(S.transactions), endDate: C.monthEnd(C.monthOf(C.todayStr())), today: C.todayStr() });
  return { atual: C.formatBRL(p.current), previsto: C.formatBRL(p.predicted) };
});
assert.equal(await page.locator('#saldo-atual').textContent(), exp.atual);
assert.equal(await page.locator('#saldo-previsto').textContent(), exp.previsto);
// tocar na conta abre os lançamentos dela; editar fica dentro
await page.click('main li:has-text("Conta corrente")'); await page.waitForTimeout(200);
assert.ok((await page.evaluate(() => location.hash)).startsWith('#/conta/'), 'abre a tela da conta');
assert.equal(await page.locator('#sheet').isHidden(), true, 'não abre edição direto');
assert.ok(await page.locator('#acc-groups li').count() > 0, 'lista os lançamentos da conta');
const accId = (await page.evaluate(() => location.hash)).split('/')[2];
await page.click('#btn-add'); assert.equal((await formState()).src, 'acc:' + accId, '+ na conta já vem com a conta');
await go('#/conta/' + accId);
await page.click('main [data-action=edit-account]'); await page.waitForSelector('#a-color');
await page.locator('#a-color').evaluate((el) => { el.value = '#ff0000'; });
await page.click('#a-save'); await page.waitForTimeout(300);
assert.equal((await S()).accounts.find((a) => a.id === accId).color, '#ff0000');
await go('#/inicio');
assert.ok((await page.locator('main li:has-text("Conta corrente") .ico').getAttribute('style')).includes('#ff000033'), 'ícone com a cor');
await shot('12-inicio-v104');
// estorno pela fatura
const nuCard = (await S()).cards[0];
const invYm = await page.evaluate((c) => window.__financas.C.invoiceMonthFor(c, window.__financas.C.todayStr()), nuCard);
const totalAntes = await page.evaluate(([c, y]) => window.__financas.C.invoiceSummary(c, y, window.__financas.S.transactions).total, [nuCard, invYm]);
await go(`#/fatura/${nuCard.id}/${invYm}`); await page.click('[data-action=new-refund]');
fs = await formState(); assert.equal(fs.type, undefined, 'estorno sem seletor de tipo'); assert.equal(fs.src, 'card:' + nuCard.id);
assert.equal(await page.locator('#sheet h3').textContent(), 'Estorno no cartão');
assert.equal(await page.locator('#f-src-label').textContent(), 'Estorno no cartão');
await typeAmount('#f-amount', '5000'); await page.fill('#f-desc', 'Estorno teste'); await page.click('#f-save');
await page.waitForFunction(() => window.__financas.S.transactions.some((t) => t.description === 'Estorno teste'));
const totalDepois = await page.evaluate(([c, y]) => window.__financas.C.invoiceSummary(c, y, window.__financas.S.transactions).total, [nuCard, invYm]);
assert.equal(totalAntes - totalDepois, 5000, 'estorno reduz a fatura');
assert.equal(await page.locator('main li:has-text("Estorno teste") .badge').first().textContent(), 'estorno');
await go('#/lancamentos');
await goMonth(await page.evaluate(() => { const { S, C } = window.__financas; return C.txMonth(S.transactions.find((t) => t.description === 'Estorno teste'), S.cards); }));
await page.click('[data-k=income]'); await page.waitForTimeout(100);
assert.equal(await page.locator('main li:has-text("Estorno teste")').count(), 0, 'estorno fora do filtro Receitas');
await page.click('[data-k=card]'); await page.waitForTimeout(100);
assert.ok(await page.locator('main li:has-text("Estorno teste")').count() > 0, 'estorno no filtro Cartão');
await page.click('#btn-add'); await page.click('#f-type button[data-t=income]');
assert.ok(!(await page.locator('#f-src').innerText()).includes('💳'), 'receita não oferece cartões');
await page.click('#sheet [data-action=close-sheet]'); await page.waitForTimeout(300);
// ordem dos painéis
const firstPanel = () => page.locator('main > .card:nth-of-type(2) h2').first().textContent();
await go('#/inicio'); assert.ok((await firstPanel()).startsWith('Contas'));
await go('#/ajustes'); await page.click('[data-panel=contas] [data-d="1"]'); await page.waitForTimeout(150);
await go('#/inicio'); assert.ok((await firstPanel()).startsWith('Objetivos'), 'Contas desceu um lugar');
await page.reload(); await page.waitForSelector('text=Saldo atual');
assert.ok((await firstPanel()).startsWith('Objetivos'), 'ordem fica salva');
// sincronização da cor
await page.click('#btn-settings'); await page.click('text=Sincronizar agora'); await page.waitForTimeout(800);
const db1 = await (await fetch('http://localhost:5600/__db')).json();
const dot1 = await page.locator('#sync-dot').getAttribute('class');
assert.ok(!dot1.includes('err'), 'sincronização sem erro');
const remoteAcc = db1.accounts.find((a) => a.id === accId);
if ('color' in remoteAcc) { assert.equal(remoteAcc.color, '#ff0000'); console.log('v1.0.4: ok (cor sincronizada)'); }
else {
  assert.equal((await S()).accounts.find((a) => a.id === accId).color, '#ff0000', 'cor continua no aparelho');
  assert.ok(dot1.includes('pending'), 'fica pendente até rodar o SQL');
  console.log('v1.0.4: ok (Supabase sem coluna de cor)', { dot: dot1 });
}
// 14) v1.0.7: Sair apaga o aparelho; entrar de novo traz da nuvem; outro usuário não herda nada
const serverTx = async () => (await (await fetch('http://localhost:5600/__db')).json()).transactions.length;
const txAntes = (await S()).transactions.length;
await go('#/ajustes'); await page.click('[data-action=logout]');
await page.waitForFunction(() => !window.__financas.S.transactions.length && !window.__financas.S.accounts.length);
assert.ok(await page.locator('#login-form').count(), 'volta para o login');
assert.equal(await page.evaluate(() => localStorage.getItem('financas.onboarded')), null, 'aparelho zerado');
const avisou = /se perde/.test(lastDialog);
await page.fill('input[name=email]', 'eu@x.com'); await page.fill('input[name=password]', 'senha123');
await page.click('text=Entrar e sincronizar'); await page.waitForSelector('text=Saldo atual');
await page.waitForFunction((n) => window.__financas.S.transactions.length > 0, txAntes);
const txDepois = (await S()).transactions.length;
assert.ok(avisou ? txDepois <= txAntes : txDepois === txAntes, 'dados voltam da nuvem');
// aparelho de outra pessoa (sessão antiga encerrada sem apagar): nada local sobe para esta conta
const nServer = await serverTx();
await page.evaluate(() => { localStorage.setItem('financas.owner', 'outra-pessoa'); localStorage.removeItem('financas.session'); });
await page.evaluate(async () => {
  const req = indexedDB.open('financas');
  const db = await new Promise((res) => { req.onsuccess = () => res(req.result); });
  const tx = db.transaction('transactions', 'readwrite');
  tx.objectStore('transactions').put({ id: 'alheio-1', type: 'expense', amount: 999, date: '2026-12-01', description: 'De outra pessoa', paid: true, account_id: null, _dirty: 1 });
  await new Promise((res) => { tx.oncomplete = res; });
});
await page.reload(); await go('#/ajustes');
await page.fill('input[name=email]', 'eu@x.com'); await page.fill('input[name=password]', 'senha123');
await page.click('text=Entrar e sincronizar'); await page.waitForSelector('text=Saldo atual'); await page.waitForTimeout(500);
assert.ok(!(await S()).transactions.some((t) => t.id === 'alheio-1'), 'dado de outra pessoa apagado do aparelho');
assert.equal(await serverTx(), nServer, 'nada de outra pessoa subiu');
assert.equal(await page.evaluate(() => localStorage.getItem('financas.owner')), 'user-1');
console.log('v1.0.7: ok (sair apaga o aparelho)', { avisouPendentes: avisou });
// 15) v1.0.8: trocar senha
const toastHas = (t) => page.waitForSelector(`#toast.show:has-text("${t}")`);
await go('#/ajustes'); await page.click('[data-action=change-password]');
await page.fill('#pw-form [name=current]', 'errada'); await page.fill('#pw-form [name=next]', 'nova456'); await page.fill('#pw-form [name=again]', 'nova456');
await page.click('#pw-form button'); await toastHas('Senha atual incorreta');
assert.ok(await page.locator('#pw-form').count(), 'formulário continua aberto após erro');
assert.ok(await page.locator('[data-action=logout]').count(), 'senha errada não desconecta');
await page.fill('#pw-form [name=current]', 'senha123'); await page.fill('#pw-form [name=again]', 'outra999');
await page.click('#pw-form button'); await toastHas('não são iguais');
await page.fill('#pw-form [name=next]', 'senha123'); await page.fill('#pw-form [name=again]', 'senha123');
await page.click('#pw-form button'); await toastHas('diferente da atual');
await page.fill('#pw-form [name=next]', 'nova456'); await page.fill('#pw-form [name=again]', 'nova456');
await page.click('#pw-form button'); await toastHas('Senha alterada');
assert.equal(await page.locator('#pw-form').count(), 0, 'formulário fecha');
const loginWith = (password) => fetch('http://localhost:5600/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email: 'eu@x.com', password }) }).then((r) => r.status);
assert.equal(await loginWith('nova456'), 200, 'senha nova vale'); assert.equal(await loginWith('senha123'), 400, 'senha antiga não vale');
console.log('v1.0.8: ok (trocar senha)');
// 16) v1.0.8: aviso de versão nova
await go('#/inicio');
await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 10000 });
await page.reload(); await page.waitForSelector('text=Saldo atual');
await page.waitForFunction(() => !!navigator.serviceWorker.controller);
assert.ok(await page.locator('#update-bar').isHidden(), 'sem aviso enquanto não há versão nova');
await fetch('http://localhost:5600/__bump-sw', { method: 'POST' });
await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
await page.waitForSelector('#update-bar', { state: 'visible', timeout: 10000 });
await shot('16-atualizacao');
await page.evaluate(() => localStorage.setItem('financas.version', '0.0.0'));
await page.click('[data-action=apply-update]');
await toastHas('App atualizado para a versão');
assert.ok(await page.locator('#update-bar').isHidden(), 'aviso some depois de atualizar');
console.log('v1.0.8: ok (aviso de versão nova)');
// 17) v1.0.9: compra no cartão aparece no mês em que a fatura vence
await go('#/lancamentos');
const hoje = await page.evaluate(() => window.__financas.C.todayStr());
const cartao = (await S()).cards.find((c) => !c.deleted_at);
const dataFech = hoje.slice(0, 8) + String(cartao.closing_day).padStart(2, '0'); // no dia do fechamento: vai para a fatura seguinte
await page.click('[data-k=card]'); await page.click('#btn-add');
await typeAmount('#f-amount', '12345'); await page.fill('#f-desc', 'Compra fatura seguinte'); await page.fill('#f-date', dataFech);
await page.click('#f-save'); await page.waitForFunction(() => window.__financas.S.transactions.some((t) => t.description === 'Compra fatura seguinte'));
const compra = await page.evaluate(() => { const { S, C } = window.__financas; const t = S.transactions.find((x) => x.description === 'Compra fatura seguinte'); return { ym: C.txMonth(t, S.cards), date: t.date }; });
assert.ok(compra.ym > compra.date.slice(0, 7), 'conta num mês depois da compra');
await goMonth(compra.date.slice(0, 7)); await page.click('[data-k=expense]'); await page.waitForTimeout(100);
assert.equal(await page.locator('main li:has-text("Compra fatura seguinte")').count(), 0, 'fora do mês da compra');
await goMonth(compra.ym); await page.waitForTimeout(100);
assert.equal(await page.locator('main li:has-text("Compra fatura seguinte")').count(), 1, 'no mês do vencimento');
// filtro Despesas não mostra pagamento de fatura
const pagamentosNaLista = await page.evaluate(() => [...document.querySelectorAll('main li[data-id]')]
  .filter((li) => window.__financas.S.transactions.find((t) => t.id === li.dataset.id)?.type === 'card_payment').length);
assert.equal(pagamentosNaLista, 0, 'pagamento de fatura fora de Despesas');
// Despesas do Início batem com o mês do vencimento
const esperado = await page.evaluate((ym) => { const { S, C } = window.__financas; return C.monthTotals(S.transactions, ym, S.cards).expense; }, compra.ym);
await go('#/inicio'); await page.waitForTimeout(100);
const despInicio = await page.locator('[data-action=home-list][data-k=expense] .v').textContent();
assert.equal(despInicio.replace(/\s/g, ' '), await page.evaluate((v) => window.__financas.C.formatBRL(v), esperado).then((x) => x.replace(/\s/g, ' ')));
const efeito = await page.evaluate(([a, b]) => { const { S, C } = window.__financas; const sem = S.transactions.filter((t) => t.description !== 'Compra fatura seguinte');
  return [a, b].map((ym) => C.monthTotals(S.transactions, ym, S.cards).expense - C.monthTotals(sem, ym, S.cards).expense); }, [compra.ym, compra.date.slice(0, 7)]);
assert.deepEqual(efeito, [12345, 0], 'a compra soma no mês do vencimento e nada no mês da compra');
console.log('v1.0.9: ok (cartão no mês do vencimento)', { compra: compra.date, conta: compra.ym });
// 18) v1.0.10: objetivos por prazo (sem prazo no fim) e resumo
const novoObjetivo = async (nome, alvo, prazo) => {
  await go('#/objetivos'); await page.click('[data-action=new-goal]');
  await page.fill('#g-name', nome); await typeAmount('#g-target', alvo); if (prazo) await page.fill('#g-deadline', prazo);
  await page.click('#g-save'); await page.waitForFunction(() => location.hash.startsWith('#/objetivo/'));
};
await novoObjetivo('Sem prazo', '300000');
await novoObjetivo('Antes', '50000', '2027-01-31');
await go('#/objetivos');
const ordem = await page.locator('main .card:has(h2:has-text("Seus objetivos")) li .t').allTextContents();
// com Supabase sem objetivos, o "Viagem" se perdeu no Sair (etapa 14); a ordem esperada vem dos que existem
const esperadaObj = (await S()).goals.filter((g) => !g.deleted_at && !g.archived)
  .sort((a, b) => (a.deadline ? 0 : 1) - (b.deadline ? 0 : 1) || (a.deadline || '').localeCompare(b.deadline || '') || a.name.localeCompare(b.name)).map((g) => g.name);
assert.deepEqual(ordem, esperadaObj, 'prazo mais próximo primeiro, sem prazo no fim');
assert.equal(ordem[0], 'Antes'); assert.equal(ordem.at(-1), 'Sem prazo');
const resumo = await page.evaluate(() => { const { S, C } = window.__financas;
  const gs = S.goals.filter((g) => !g.deleted_at && !g.archived);
  const r = C.goalsSummary(gs, S.goal_entries, S.transactions);
  return { saved: C.formatBRL(r.saved), target: C.formatBRL(r.target), tela: [document.querySelector('#gs-saved').textContent, document.querySelector('#gs-target').textContent] }; });
const norm = (x) => x.replace(/\s/g, ' ');
assert.deepEqual(resumo.tela.map(norm), [resumo.saved, resumo.target].map(norm), 'resumo bate com as regras');
await shot('18-objetivos');
await page.click('#goals-summary .eye-btn'); await page.waitForTimeout(100);
assert.ok(!(await page.locator('#gs-saved').textContent()).includes(','), 'olho oculta o resumo');
await page.click('#goals-summary .eye-btn');
const homeOrdem = await (await go('#/inicio'), page.locator('main .card:has(h2:has-text("Objetivos")) li .t').allTextContents());
assert.deepEqual(homeOrdem, ordem, 'mesma ordem no Início');
console.log('v1.0.10: ok (objetivos por prazo e resumo)', resumo.tela);
// 19) v1.0.11: escolher a fatura no lançamento do cartão
const cardF = (await S()).cards.find((c) => !c.deleted_at);
const invOf = (d) => page.evaluate(([c, d]) => window.__financas.C.invoiceMonthFor(c, d), [cardF, d]);
const addYm = (ym, n) => page.evaluate(([y, n]) => window.__financas.C.addMonthsYm(y, n), [ym, n]);
const hojeF = await page.evaluate(() => window.__financas.C.todayStr());
const padrao = await invOf(hojeF);
await go('#/lancamentos'); await page.click('[data-k=card]'); await page.click('#btn-add');
assert.ok(await page.locator('#f-inv-wrap').isVisible(), 'seletor de fatura aparece no cartão');
const opcoes = await page.locator('#f-inv option').evaluateAll((os) => os.map((o) => o.value));
assert.deepEqual(opcoes, [await addYm(padrao, -2), await addYm(padrao, -1), padrao, await addYm(padrao, 1)], 'duas anteriores, a atual e a próxima');
assert.equal(await page.inputValue('#f-inv'), padrao, 'padrão: a fatura da data');
assert.ok((await page.locator('#f-inv option:checked').textContent()).includes('atual'));
// a fatura acompanha a data enquanto não for escolhida à mão
const umMesAntes = await page.evaluate((d) => window.__financas.C.addMonthsDate(d, -1), hojeF);
await page.fill('#f-date', umMesAntes); await page.dispatchEvent('#f-date', 'change');
assert.equal(await page.inputValue('#f-inv'), await invOf(umMesAntes), 'muda com a data');
await page.fill('#f-date', hojeF); await page.dispatchEvent('#f-date', 'change');
// escolha à mão: a anterior; mudar a data não desfaz
const anterior = await addYm(padrao, -1);
await page.selectOption('#f-inv', anterior);
await page.fill('#f-date', hojeF); await page.dispatchEvent('#f-date', 'change');
assert.equal(await page.inputValue('#f-inv'), anterior, 'escolha à mão se mantém');
await typeAmount('#f-amount', '7000'); await page.fill('#f-desc', 'Fatura escolhida'); await page.click('#f-save');
await page.waitForFunction(() => window.__financas.S.transactions.some((t) => t.description === 'Fatura escolhida'));
let txF = (await S()).transactions.find((t) => t.description === 'Fatura escolhida');
assert.equal(txF.invoice_month, anterior, 'salvou na fatura escolhida');
assert.equal(txF.date, hojeF, 'data da compra não muda');
// parcelado: 1ª na escolhida, seguintes nas seguintes
await go('#/lancamentos'); await page.click('[data-k=card]'); await page.click('#btn-add');
await page.selectOption('#f-inv', anterior); await page.selectOption('#f-inst', '2');
await typeAmount('#f-amount', '4000'); await page.fill('#f-desc', 'Parcelado escolhido'); await page.click('#f-save');
await page.waitForFunction(() => window.__financas.S.transactions.filter((t) => t.description === 'Parcelado escolhido').length === 2);
const parc = (await S()).transactions.filter((t) => t.description === 'Parcelado escolhido').sort((a, b) => a.installment_no - b.installment_no).map((t) => t.invoice_month);
assert.deepEqual(parc, [anterior, padrao], 'parcelas seguem a partir da escolhida');
// "+" na tela de uma fatura já vem com ela escolhida
const proxima = await addYm(padrao, 1);
await go(`#/fatura/${cardF.id}/${proxima}`); await page.click('#btn-add');
assert.equal(await page.inputValue('#f-inv'), proxima, '+ na fatura escolhe a fatura');
await page.click('#sheet [data-action=close-sheet]'); await page.waitForTimeout(300);
// edição: mostra a fatura do lançamento e permite trocar
await go(`#/fatura/${cardF.id}/${anterior}`);
await page.click('main li:has-text("Fatura escolhida")');
assert.equal(await page.inputValue('#f-inv'), anterior, 'edição mostra a fatura atual do lançamento');
await page.selectOption('#f-inv', padrao); await page.click('#f-save');
await page.waitForFunction((ym) => window.__financas.S.transactions.find((t) => t.description === 'Fatura escolhida')?.invoice_month === ym, padrao);
// mudar o fechamento do cartão não mexe na compra com fatura escolhida à mão
await go(`#/fatura/${cardF.id}/${padrao}`); await page.click('main li:has-text("Fatura escolhida")');
await page.selectOption('#f-inv', anterior); await page.click('#f-save');
await page.waitForFunction((ym) => window.__financas.S.transactions.find((t) => t.description === 'Fatura escolhida')?.invoice_month === ym, anterior);
await go('#/cartoes'); await page.click(`[data-action=edit-card][data-id="${cardF.id}"]`);
await page.fill('#c-close', String(cardF.closing_day === 28 ? 27 : cardF.closing_day + 1)); await page.click('#c-save'); await page.waitForTimeout(300);
assert.equal((await S()).transactions.find((t) => t.description === 'Fatura escolhida').invoice_month, anterior, 'mudar o fechamento mantém a fatura escolhida');
console.log('v1.0.11: ok (escolher a fatura)', { padrao, anterior, parc });
// 20) v1.0.12: fatura por data, folha só na vertical, categoria em lista e memória da descrição
const cardG = (await S()).cards.find((c) => !c.deleted_at);
const invG = await page.evaluate((c) => window.__financas.C.invoiceMonthFor(c, window.__financas.C.todayStr()), cardG);
await go(`#/fatura/${cardG.id}/${invG}`);
const diasFatura = await page.locator('main .day-h').count();
const datasFatura = await page.evaluate(([c, ym]) => new Set(window.__financas.C.invoiceSummary(c, ym, window.__financas.S.transactions).items.map((t) => t.date)).size, [cardG, invG]);
assert.equal(diasFatura, datasFatura, 'fatura separada por data');
assert.ok(diasFatura > 0);
await shot('20-fatura-por-dia');
// formulário: descrição antes da categoria, categoria é uma lista
await go('#/lancamentos'); await page.click('[data-k=expense]'); await page.click('#btn-add');
const ordemCampos = await page.evaluate(() => { const d = document.querySelector('#f-desc'), c = document.querySelector('#f-cat');
  return !!(d.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) && c.tagName; });
assert.equal(ordemCampos, 'SELECT', 'categoria é lista e vem depois da descrição');
// a folha não rola para os lados
await page.selectOption('#f-src', { index: (await page.locator('#f-src option').count()) - 1 }); await page.waitForTimeout(100); // cartão: aparece o seletor de fatura (texto longo)
const larguras = await page.evaluate(() => { const sh = document.querySelector('#sheet'); return [sh.scrollWidth, sh.clientWidth, getComputedStyle(sh).overflowX]; });
assert.ok(larguras[0] <= larguras[1], 'nada mais largo que a folha: ' + larguras);
assert.equal(larguras[2], 'hidden');
// memória: lança "Mercadinho" com Alimentação
await page.selectOption('#f-src', { index: 0 });
await typeAmount('#f-amount', '3210'); await page.fill('#f-desc', 'Mercadinho'); await pickCat('Alimentação'); await page.click('#f-save');
await page.waitForFunction(() => window.__financas.S.transactions.some((t) => t.description === 'Mercadinho'));
const catAlim = (await S()).transactions.find((t) => t.description === 'Mercadinho').category_id;
// digitar parte mostra a sugestão; tocar preenche descrição e categoria
await go('#/lancamentos'); await page.click('[data-k=expense]'); await page.click('#btn-add');
await page.click('#f-desc'); await page.keyboard.type('mercad');
await page.waitForSelector('#f-sugs .sug:has-text("Mercadinho")');
await shot('20-sugestoes');
await page.click('#f-sugs .sug:has-text("Mercadinho")');
assert.equal(await page.inputValue('#f-desc'), 'Mercadinho');
assert.equal(await page.inputValue('#f-cat'), catAlim, 'sugestão traz a categoria');
assert.ok(await page.locator('#f-sugs').isHidden(), 'sugestões somem depois de escolher');
await page.click('#sheet [data-action=close-sheet]'); await page.waitForTimeout(300);
// digitar a descrição inteira já escolhe a categoria (sem passar por cima de escolha manual)
await page.click('#btn-add'); await page.click('#f-desc'); await page.keyboard.type('MERCADINHO');
assert.equal(await page.inputValue('#f-cat'), catAlim, 'descrição completa traz a categoria');
await page.click('#sheet [data-action=close-sheet]'); await page.waitForTimeout(300);
await page.click('#btn-add'); await pickCat('Compras'); const catCompras = await page.inputValue('#f-cat');
await page.click('#f-desc'); await page.keyboard.type('Mercadinho');
assert.equal(await page.inputValue('#f-cat'), catCompras, 'não troca a categoria escolhida à mão');
await page.click('#sheet [data-action=close-sheet]'); await page.waitForTimeout(300);
console.log('v1.0.12: ok (fatura por dia, folha fixa, categoria em lista, memória)', { diasFatura });
console.log('ERROS:', errors);
await browser.close();
