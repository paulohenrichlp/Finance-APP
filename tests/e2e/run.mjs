import { createRequire } from 'node:module'; const { chromium, devices } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('dialog', (d) => d.accept());
const shot = (n) => page.screenshot({ path: `/tmp/${n}.png` });
const sel = async (s) => page.locator(s).first();
const typeAmount = async (id, digits) => { await page.fill(id, ''); await page.locator(id).pressSequentially(digits); };
const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__financas.S)));

await page.goto('http://localhost:5600/app/');
await page.waitForSelector('text=Bem-vindo');
await shot('01-boasvindas');
await page.click('text=Começar');
await page.waitForSelector('text=Saldo em contas');

// 1) despesa simples na conta
await page.click('#btn-add');
await typeAmount('#f-amount', '4590');
await page.click('#f-cats button:has-text("Alimentação")');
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
await page.click('#f-cats button:has-text("Compras")');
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
await page.click('#f-cats button:has-text("Salário")');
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
await page.click('li:has-text("Celular")');
await page.click('#f-del'); await page.waitForSelector('text=excluídos');
s = await S();
console.log('vivos com parcelas:', s.transactions.filter(t => t.installment_total === 3 && !t.deleted_at).length);

// 8) persistência após recarregar
await page.goto('http://localhost:5600/app/#/inicio'); await page.reload(); await page.waitForSelector('text=Saldo em contas');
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
console.log('ERROS:', errors);
await browser.close();
