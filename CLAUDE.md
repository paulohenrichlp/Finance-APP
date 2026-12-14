# Contexto para o Claude Code

App pessoal de finanças (uso de uma pessoa só), PWA para iPhone. Idioma da interface e da conversa: português do Brasil.

## Decisões
- PWA sem etapa de build: HTML + CSS + ES modules puros. Sem frameworks nem dependências em runtime. Hospedagem estática (GitHub Pages).
- Offline primeiro: IndexedDB (`js/db.js`) é a fonte primária; `js/sync.js` sincroniza com Supabase via REST (fetch puro).
- Sync: registros locais alterados recebem `_dirty: 1`; push = upsert em lote; pull = linhas com `synced_at` > último pull (carimbo do servidor via trigger). Trigger ignora updates com `updated_at` mais antigo (last-write-wins). Exclusão lógica (`deleted_at`); DELETE físico revogado.
- Dinheiro sempre em centavos inteiros (`bigint` no banco). Nunca usar float.
- Fatura identificada pelo mês de fechamento (`invoice_month` = 'YYYY-MM'). Compra com data >= dia de fechamento vai para a fatura seguinte. Não existe tabela `invoices`: status/total são calculados (`invoiceSummary`). Pagamento de fatura = transação `type='card_payment'`. No formulário, lançamento no cartão tem o seletor "Fatura" (`invoiceChoices`: duas anteriores, a da data e a seguinte; padrão = a da data, que acompanha a data até ser escolhida à mão). `buildTransactions({ invoiceMonth })`: 1ª parcela/repetição na escolhida, seguintes nas seguintes. Fatura escolhida à mão = `invoice_month` diferente de `invoiceMonthFor(card, date)`; mudar o fechamento do cartão não mexe nelas.
- Transferência = uma transação `type='transfer'` com `account_id` (origem) e `to_account_id` (destino).
- Objetivos: tabelas `goals` e `goal_entries` (kind `deposit`/`withdraw`, amount > 0). Movimento que passa por conta tem `transaction_id`: aporte = despesa (categoria "Objetivos"), retirada = receita. O valor do lançamento ligado é o que vale; excluir o lançamento tira o valor do objetivo (`goalSaved`). Dinheiro "de fora" não cria lançamento. Ordem (tela e Início): prazo mais próximo primeiro, sem prazo no fim, empate por nome (`sortGoals`). A tela Objetivos tem o card "Total dos objetivos" (`goalsSummary`: guardado, soma das metas, o que falta somando a falta de cada um).
- Olho (ocultar valores): `ui.hide`, salvo em `localStorage['financas.hideValues']`. Exibição usa `brl()` (respeita o olho); campos de digitação usam `C.formatBRL` direto.
- Início: topo mostra o mês (`ui.month`, compartilhado com Lançamentos/Relatórios/Conta) com setas; tocar no mês volta ao atual. "Saldo atual" só conta o que foi pago e não depende do mês; "Previsto no fim de <mês>" = `projectedBalance` (pendentes fora do cartão + faturas que vencem até o fim do mês, atrasadas incluídas). Painéis abaixo do saldo têm ordem configurável em Ajustes (`localStorage['financas.homeOrder']`).
- Regime de caixa: compra/estorno no cartão conta no mês em que a fatura VENCE (`C.txMonth(tx, cards)` = mês de `dueDate(card, invoice_month)`), em tudo que é mensal: lista de Lançamentos, totais do Início, relatórios, evolução e CSV do mês. A data exibida no item continua sendo a da compra. `monthTotals`/`byCategory`/`monthlyEvolution` recebem `cards` (sem ele, vale a data da compra). Filtro Despesas não mostra `card_payment`.
- Estorno = receita com `card_id` (reduz fatura e despesas). Só nasce pelo "Lançar estorno" da tela da fatura (formulário próprio, sem seletor de tipo). Fica fora de tudo que é "Receitas" (totais, filtro, relatório, opções do formulário de Receita) e aparece só no cartão: fatura e filtro Cartão.
- Vários usuários no mesmo Supabase: isolamento pela RLS (`user_id = auth.uid()`, trigger força o dono). No aparelho: "Sair" sincroniza, avisa se ficou algo pendente e apaga o banco local e as preferências (`wipeDevice`). `localStorage['financas.owner']` guarda o dono; login com outro usuário apaga o aparelho antes do `markAllDirty`, para nada alheio subir.
- Trocar senha (Ajustes): `Sync.changePassword` entra de novo com a senha atual (valida e cumpre o "login recente" do Supabase) e faz `PUT /auth/v1/user`.
- Atualização: o service worker novo assume a página (`controllerchange`) e aparece a faixa "Nova versão disponível" (`#update-bar`); o app chama `reg.update()` ao voltar para a tela e a cada 30 min. Depois de recarregar, toast "App atualizado para a versão X" (`localStorage['financas.version']`). O sw.js busca com `cache: 'no-cache'` e só intercepta o próprio escopo. O e2e roda com o service worker ativo (localhost é contexto seguro).
- Colunas novas em tabelas antigas entram em `OPTIONAL_COLUMNS` (`js/sync.js`): sem a coluna no Supabase, o registro sobe sem ela e fica pendente enquanto tiver valor nela; o download preserva o valor local.
- Tabelas novas no Supabase entram em `OPTIONAL` (`js/sync.js`): se o schema.sql ainda não foi rodado, são puladas sem travar o resto da sincronização.
- Regras de negócio ficam em `js/core.js` (funções puras) e TODA regra nova ganha teste em `tests/core.test.mjs`.

## Comandos
- `node --test tests/core.test.mjs`
- `node tests/e2e/mock.mjs . &` e depois `node tests/e2e/run.mjs` (Playwright, viewport de iPhone, Supabase simulado). Reinicie o mock a cada rodada (ele guarda estado) e confira que ele realmente parou: um mock antigo na porta 5600 faz o novo falhar em silêncio e o teste herda dados velhos. No Windows, use `Start-Process -PassThru` e `Stop-Process -Id` (PowerShell). `--sem-objetivos --sem-cor` simula um Supabase sem as mudanças de banco recentes; rode o e2e nos dois modos. No Windows, `app.js` usa CRLF: cuidado ao substituir trechos por script.
- A cada mudança: subir a versão em `js/app.js` (`VERSION`) e em `sw.js` (`CACHE`), rodar os testes e pedir confirmação antes de enviar ao GitHub.
- Mudanças no banco: editar `supabase/schema.sql` de forma idempotente (incluir a tabela nas listas de trigger e RLS), atualizar `COLUMNS`/`ORDER` em `js/sync.js`, `TABLES` e `DB_VERSION` em `js/db.js`, e o mock. Avisar o usuário para rodar o schema.sql no Supabase.

## Fora do escopo atual (ideias futuras)
Orçamento por categoria, recorrência infinita (hoje é "repetir por N meses"), subcategorias na interface, importação de extrato OFX/CSV, bloqueio por Face ID (WebAuthn).
