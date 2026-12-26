# Portefólio Tracker — instruções para o Claude

App pessoal (TanStack Start com SSR, React, Supabase) para gerir uma carteira de investimentos de um residente em Portugal (IRS, broker XTB). Responder sempre em **português europeu**, de forma direta, e explicar o que se alterou em cada passo.

Visão geral, estrutura e convenções: `README.md`. Decisões de arquitetura: @AGENTS.md

## Fluxo de trabalho

O Lovable deixou de fazer parte do fluxo: o código edita-se aqui, o GitHub guarda-o e a Vercel publica-o.

1. Cada alteração numa branch própria, a partir do `origin/main` atualizado. Nunca commit direto no `main`.
2. Antes de **cada** push, correr e ver passar:
   ```sh
   bun run lint
   bunx tsc --noEmit
   bun run test
   ```
   Se mexer em `vite.config.ts`, dependências ou `bun.lock`, correr também `NITRO_PRESET=vercel bun run build`.
3. Push da branch → a Vercel cria uma _preview_ (`portefolio-tracker-git-<branch>-zeduarte10-5394.vercel.app`).
4. Abrir um PR para o `main` → só então a CI do GitHub corre os mesmos checks (o push da branch, sozinho, não a arranca).
5. Merge no `main` (só quando o utilizador pedir) → a Vercel publica em produção: `https://portefolio-tracker.vercel.app`.

Instalar dependências com `bun install --frozen-lockfile`; o `bun.lock` aponta para o registo público do npm.

## Base de dados (Supabase externo `azekwmamjovoguauncrg`)

- Os dados reais estão neste projeto, não na Lovable Cloud. `supabase/migrations/` é a fonte de verdade.
- **Não há base de testes:** o desenvolvimento local e as _previews_ usam esta mesma base (URL fixo em `vite.config.ts`). Comprar, vender, importar, editar ou apagar numa _preview_ altera a carteira real; não o fazer para testar sem pedido explícito.
- **`apply_migration` atua logo na produção, antes do merge.** Mostrar o SQL e pedir confirmação antes de aplicar qualquer migração. Tem de ser compatível com a versão publicada: primeiro acrescentar, e só remover ou mudar o nome depois de o código novo estar em produção.
- Alterações de schema só por migração: aplicar com `apply_migration` do Supabase e depois criar o ficheiro em `supabase/migrations/` com o nome **igual à versão registada** (`list_migrations`). Sem isso, o check do Supabase no GitHub falha.
- Antes de mudar o schema, ver as tabelas existentes. Todas as tabelas têm RLS (`auth.uid() = user_id`); tabelas novas também.
- Não há outra pasta de migrações: o `drizzle/` da Lovable Cloud foi removido e não deve voltar.
- A Edge Function `supabase/functions/sync-etf-holdings/` publica-se à parte (`deploy_edge_function`, `verify_jwt = true`); o ficheiro no repositório tem de ficar igual ao publicado.

## Segredos e configuração

Nunca pedir segredos no chat nem os escrever em ficheiros do repositório. Só dizer onde se definem:

- **Vercel** (Production e Preview): lista completa das variáveis na secção «Publicação» do `README.md`; ao criar ou mudar uma, atualizar essa tabela.
- O repositório é público: nada de valores, posições ou referências reais da carteira em código, testes, docs, commits ou PRs.
- **GitHub Actions:** variável `SITE_URL` e segredo `CRON_SECRET` (o mesmo valor da Vercel).
- `EXTERNAL_SUPABASE_SERVICE_KEY` e `CRON_SECRET` servem as três tarefas agendadas (snapshot diário, resumo das 9h e cópia de segurança semanal): ao rodá-los, confirmar todas.

O URL e a chave pública do Supabase estão em `vite.config.ts` (são públicos).

O snapshot diário é agendado na Vercel (`crons` em `vite.config.ts`: 22h UTC, só em produção; chama `GET /api/public/cron/daily-snapshot` com o `CRON_SECRET`), com `.github/workflows/daily-snapshot.yml` de reserva (21:30 UTC, `POST`). A data é a do último agendamento das 21:30 UTC e a reserva não substitui uma fotografia já gravada depois do fecho; só o HTTP 200 conta como sucesso (207 = nada ou parte por gravar).

O resumo das 9h é agendado na Vercel (`crons` em `vite.config.ts`: 8h e 9h UTC, dias úteis, só em produção; chama `GET /api/public/cron/morning-digest` com o `CRON_SECRET`), com `.github/workflows/morning-digest.yml` de reserva (os agendamentos do GitHub chegam a atrasar horas). O endpoint só envia entre as 9h e as 12h de Lisboa e uma vez por dia (`notification_log`).

## Regras

- Pedir confirmação explícita antes de operações destrutivas: `DROP`, `DELETE`/`UPDATE` em massa, apagar colunas, apagar ficheiros fora do âmbito, `force push`, reescrever histórico.
- Não fazer merge no `main` nem mexer nele sem pedido.
- Cálculos fiscais e financeiros: lógica pura em `src/lib/*.ts`, com testes; formatação sempre pelos helpers de `src/lib/format.ts` (PT-PT).
