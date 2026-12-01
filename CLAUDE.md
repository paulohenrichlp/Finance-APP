# Contexto para o Claude Code

App pessoal de finanças (uso de uma pessoa só), PWA para iPhone. Idioma da interface e da conversa: português do Brasil.

## Decisões
- PWA sem etapa de build: HTML + CSS + ES modules puros. Sem frameworks nem dependências em runtime. Hospedagem estática (GitHub Pages).
- Offline primeiro: IndexedDB (`js/db.js`) é a fonte primária; `js/sync.js` sincroniza com Supabase via REST (fetch puro).
- Sync: registros locais alterados recebem `_dirty: 1`; push = upsert em lote; pull = linhas com `synced_at` > último pull (carimbo do servidor via trigger). Trigger ignora updates com `updated_at` mais antigo (last-write-wins). Exclusão lógica (`deleted_at`); DELETE físico revogado.
- Dinheiro sempre em centavos inteiros (`bigint` no banco). Nunca usar float.
- Fatura identificada pelo mês de fechamento (`invoice_month` = 'YYYY-MM'). Compra com data >= dia de fechamento vai para a fatura seguinte. Não existe tabela `invoices`: status/total são calculados (`invoiceSummary`). Pagamento de fatura = transação `type='card_payment'`.
- Transferência = uma transação `type='transfer'` com `account_id` (origem) e `to_account_id` (destino).
- Regras de negócio ficam em `js/core.js` (funções puras) e TODA regra nova ganha teste em `tests/core.test.mjs`.

## Comandos
- `node --test tests/core.test.mjs`
- `node tests/e2e/mock.mjs . &` e depois `node tests/e2e/run.mjs` (Playwright, viewport de iPhone, Supabase simulado)
- Ao alterar arquivos servidos, subir a versão do cache em `sw.js`.
- Mudanças no banco: editar `supabase/schema.sql` de forma idempotente e atualizar `COLUMNS` em `js/sync.js`.

## Fora do escopo atual (ideias futuras)
Orçamento por categoria, metas, recorrência infinita (hoje é "repetir por N meses"), subcategorias na interface, importação de extrato OFX/CSV, bloqueio por Face ID (WebAuthn).
