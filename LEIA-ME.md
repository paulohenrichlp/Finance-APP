# Finanças: app pessoal de controle financeiro

App web instalável (PWA) para iPhone. Funciona sem internet, guarda tudo no aparelho e sincroniza com o seu Supabase.

O que já faz: lançamentos (despesa, receita, transferência), categorias, contas, cartões com fatura (fechamento, vencimento, parcelamento, pagamento), contas pendentes, objetivos (metas de valor), botão de olho para ocultar valores, relatórios por categoria e por mês, exportação CSV e backup em JSON.

São três passos, todos feitos uma vez só: **(1) criar o banco no Supabase, (2) publicar o app num endereço HTTPS, (3) instalar no iPhone.**

---

## 1. Criar o banco no Supabase (uns 10 minutos)

1. Crie uma conta grátis em https://supabase.com e clique em **New project**. Escolha a região **South America (São Paulo)** e anote a senha do banco.
2. No projeto, abra **SQL Editor → New query**, cole todo o conteúdo de `supabase/schema.sql` e clique em **Run**. Deve aparecer "Success".
3. Crie o seu usuário: **Authentication → Users → Add user → Create new user**. Informe e-mail e senha e marque **Auto Confirm User**.
4. Feche o cadastro para mais ninguém: **Authentication → Sign In / Providers**, desligue **Allow new users to sign up** e salve.
5. Pegue os dados de conexão em **Project Settings → API** (ou no botão **Connect**):
   - **Project URL** (ex.: `https://abcd1234.supabase.co`)
   - **Chave pública**: a `anon` ou a `publishable`. **Nunca use a `service_role` / `secret`.**

Observação: no plano grátis, o Supabase pausa projetos sem uso por cerca de uma semana. Usando o app normalmente isso não acontece. Se acontecer, basta reativar o projeto no painel; os dados do iPhone continuam lá.

## 2. Publicar o app (escolha uma opção)

O iPhone só instala web apps servidos por **HTTPS**. As duas opções abaixo são grátis.

**Opção A: GitHub Pages (recomendada, combina com o Claude Code depois)**
1. Crie um repositório no GitHub (pode ser privado só se tiver GitHub Pro; senão, público. Os seus dados **não** ficam no repositório, só o código).
2. Envie todos os arquivos desta pasta para o repositório.
3. Em **Settings → Pages**, escolha **Deploy from a branch**, branch `main`, pasta `/ (root)`, e salve.
4. Em um ou dois minutos o endereço aparece, algo como `https://seuusuario.github.io/financas/`.

**Opção B: Netlify Drop (mais rápida)**
1. Acesse https://app.netlify.com/drop e crie uma conta grátis.
2. Arraste esta pasta inteira para a página. Ela gera um endereço `https://...netlify.app`.

## 3. Instalar no iPhone

1. Abra o endereço no **Safari** (precisa ser o Safari).
2. Toque em **Compartilhar** (quadrado com seta) → **Adicionar à Tela de Início** → **Adicionar**.
3. Abra o app pelo ícone **Finanças** na tela de início.
4. Primeira vez: toque em **Conectar ao Supabase**, cole a URL e a chave pública, depois entre com o e-mail e a senha do passo 1.3. As categorias padrão e duas contas (Conta corrente e Carteira) são criadas automaticamente.
   - Se preferir testar antes sem nuvem, toque em **Começar**. Depois é só ir em Ajustes (⚙️) e conectar; o que já existir é enviado.

O ponto ao lado da engrenagem mostra a sincronização: verde = em dia, amarelo = alterações aguardando internet, vermelho = erro, cinza = sem nuvem.

---

## Como funcionam as regras

- **Valores** são guardados em centavos inteiros (sem erro de arredondamento). No campo de valor, digite só os números: `4590` vira R$ 45,90.
- **Fatura do cartão**: compras **antes** do dia de fechamento entram na fatura do mês; a partir do dia de fechamento vão para a fatura seguinte. Se o vencimento for depois do fechamento, vence no mesmo mês; senão, no mês seguinte.
- **Escolher a fatura**: ao lançar no cartão, o campo **Fatura** já vem com a fatura certa pela data, mas dá para trocar pelas duas anteriores ou pela próxima (útil quando o banco fecha a fatura num dia diferente). A data da compra não muda. No parcelado, a 1ª parcela vai na fatura escolhida e as outras nas seguintes. Ao tocar em + dentro de uma fatura, ela já vem escolhida.
- **Memória da descrição**: ao digitar a descrição, o app sugere lançamentos anteriores parecidos; toque num deles para preencher a descrição e a categoria. Se digitar uma descrição já usada, a categoria vem sozinha (se você ainda não escolheu outra).
- **Parcelado** em N vezes cria N lançamentos, um em cada fatura. Centavos que sobram ficam na 1ª parcela.
- **Mês da compra no cartão**: a compra conta no mês em que a fatura **vence**. Ex.: compra em 20/12 que entra na fatura que vence em 12/01 aparece nas despesas de janeiro (Lançamentos, Início e Relatórios). O item continua mostrando a data da compra.
- **Despesa no cartão** não mexe no saldo da conta. O saldo cai quando você registra o **pagamento da fatura**, que não é contado de novo como despesa nos relatórios.
- **Transferência** move dinheiro entre contas e não conta como receita nem despesa.
- **Pendentes**: lançamentos com data futura (ou desmarcados em "Já foi pago") não entram no saldo até você tocar em **Paguei**.
- **Objetivos**: cada objetivo tem uma meta de valor e, se quiser, um prazo (o app mostra quanto guardar por mês). Ao **Guardar**, escolha de onde vem o dinheiro: **de fora** só soma no objetivo; **de uma conta** também lança uma despesa nela (categoria "Objetivos"), que entra nos relatórios. **Retirar** funciona igual: para fora das contas, ou de volta para uma conta como receita. Excluir esse lançamento na aba Lançamentos tira o valor do objetivo. Os objetivos aparecem pelo prazo (o que vence primeiro vem antes; sem prazo, no fim), e a tela Objetivos mostra o total já guardado e a soma das metas.
- **Olho** (ao lado de "Saldo atual"): esconde todos os valores do app. O app reabre do jeito que você deixou.
- **Início**: o topo mostra o mês; as setas ‹ › trocam o mês e tocar no nome volta para o mês atual. O **Saldo atual** só muda com lançamentos já pagos/recebidos. O **Previsto no fim do mês** desconta as contas pendentes e as faturas que vencem até o fim do mês exibido (atrasadas incluídas) e soma o que falta receber. A ordem dos painéis se muda em Ajustes ⚙️.
- **Contas**: tocar numa conta no Início abre os lançamentos dela no mês; o botão **Editar** fica lá dentro (nome, tipo, saldo inicial e cor do ícone). Contas novas se criam em Ajustes ⚙️.
- **Estorno no cartão**: na tela da fatura, toque em **Lançar estorno**. Ele reduz a fatura e as despesas do mês e aparece só nos lançamentos do cartão (fatura e filtro Cartão), nunca em Receitas.
- **Sair** (em Ajustes): envia o que falta para a nuvem e apaga os dados deste aparelho. Ao entrar de novo, eles voltam da nuvem. Se algo não conseguiu subir (sem internet), o app avisa antes. Assim, outra pessoa pode entrar com o login dela no mesmo celular sem ver os seus dados.
- **Mais de um usuário**: crie em Authentication → Users → Add user (com Auto Confirm User). Cada usuário só vê os próprios dados.
- **Trocar senha**: Ajustes ⚙️ → **Trocar senha** (pede a senha atual; precisa de internet).
- **Versão nova**: quando houver atualização publicada, aparece a faixa **Nova versão do app disponível**; toque em **Atualizar**. O aviso aparece ao abrir o app ou ao voltar para ele.
- **Exclusão** é sempre lógica (fica marcada e é sincronizada).
- **Sincronização**: o iPhone é a fonte primária. Quando o mesmo registro é alterado em dois lugares, vale a alteração mais recente.

## Atualizar o app

Depois de mudar arquivos, aumente a versão em `js/app.js` (`const VERSION`) e em `sw.js` (`const CACHE = 'financas-v…'`) e publique de novo. A partir da 1.0.8, quem estiver usando o app vê a faixa **Nova versão do app disponível** e toca em **Atualizar**.

Quando uma versão mudar o banco (como a 1.0.3, que criou os Objetivos, e a 1.0.4, que criou a cor das contas), rode de novo o `supabase/schema.sql` inteiro no **SQL Editor** do Supabase. Ele não apaga dados. Até fazer isso, o app funciona normalmente, mas o que for novo fica só no aparelho, e o ponto de sincronização fica amarelo.

## Testes (para desenvolvimento)

```bash
node --test tests/core.test.mjs                 # regras de negócio (23 testes)
node tests/e2e/mock.mjs . &                      # Supabase simulado + app em http://localhost:5600/app/ (--sem-objetivos --sem-cor: Supabase desatualizado)
node tests/e2e/run.mjs                           # fluxo completo no navegador (precisa do Playwright)
```

## Estrutura

```
index.html, css/styles.css     telas
js/app.js                      interface e navegação
js/core.js                     regras de negócio puras (testadas)
js/db.js                       banco local (IndexedDB)
js/sync.js                     login e sincronização com o Supabase
sw.js, manifest.webmanifest    funcionamento offline e instalação
supabase/schema.sql            tabelas, segurança por linha (RLS) e regra de "mais recente vence"
tests/                         testes
```
