# 📊 Portefólio Tracker

Aplicação pessoal para acompanhar, analisar e projetar uma carteira de investimentos multi-classe de ativos — ações, ETFs, dividendos, REITs, metais preciosos e P2P — pensada para um investidor residente em Portugal (IRS, broker XTB).

**App em produção:** <https://portefolio-tracker.vercel.app> (Vercel; ver «Publicação» abaixo).

## O que faz

| Página                                                                 | O que mostra                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dashboard**                                                          | Valor da carteira, variação no período, rendimento passivo, alocação, FIRE, melhores e piores posições, exposição e avisos aos dados                                                                                                                                                                                                                                                                                                                                            |
| **ETFs · Ações Crescimento · REITs · Ações Dividendos · Metais · P2P** | Posições por classe, com a ficha de cada ativo (movimentos FIFO, composição dos ETFs, taxas em gramas dos metais, rondas da Scramble)                                                                                                                                                                                                                                                                                                                                           |
| **Dividendos**                                                         | Separadores _Recebidos_ (retenção na fonte por país, valores líquidos, yield sobre o custo) e _Calendário_ (projeção dos próximos pagamentos)                                                                                                                                                                                                                                                                                                                                   |
| **Desempenho**                                                         | TWR, XIRR, evolução do capital, carteira vs. S&P 500, desempenho por classe e queda máxima, a partir das fotografias diárias                                                                                                                                                                                                                                                                                                                                                    |
| **Avaliação de ações**                                                 | Valor justo de qualquer ação ou REIT (DCF com 3 cenários, DCF invertido, sensibilidade e Monte Carlo, múltiplos dos pares, DDM/PVGO, EVA/MVA, P/VC justificado nos bancos, P/AFFO e NAV nos REITs), saúde financeira (Altman, Piotroski, Beneish, equilíbrio financeiro, DuPont), gestão (ROIC vs. WACC, recompras, insiders, surpresas), macro (FED Model, Yardeni, Damodaran) e radar de valor da carteira. Metodologia em [docs/AVALIACAO-ACOES.md](docs/AVALIACAO-ACOES.md) |
| **Risco e exposição**                                                  | Riscos de concentração com look-through dos ETFs, peso real por empresa, países, setores, moedas e cobertura das gestoras                                                                                                                                                                                                                                                                                                                                                       |
| **Objetivos**                                                          | Separadores _FIRE_ (patamares, Coast FIRE), _Alocação_ (alvos e rebalanceamento por aportes, sem vender), _Projeções_ (a partir do objetivo FIRE) e _Simular compra_                                                                                                                                                                                                                                                                                                            |
| **Resumo fiscal (IRS)**                                                | Mais-valias por lote (Anexo G), dividendos e juros (Anexos J e E), estimativa de imposto e simulação de englobamento                                                                                                                                                                                                                                                                                                                                                            |
| **Importar extrato XTB**                                               | Concilia movimentos com o valor real do broker e confirma dividendos e retenções; idempotente                                                                                                                                                                                                                                                                                                                                                                                   |
| **Importar da Elementum** (em Metais)                                  | Lê no browser o PDF da página do depósito: compras (spot + ágio) e taxas em gramas, sem repetir o que já está registado, e confere o saldo com o do portal                                                                                                                                                                                                                                                                                                                      |
| **Fecho do mês**                                                       | Passos da rotina mensal (extrato XTB, dividendos, Elementum e Scramble): os dois primeiros ficam feitos quando os dados chegam, os outros confirmam-se à mão                                                                                                                                                                                                                                                                                                                    |

Uma tarefa diária (`/api/public/cron/daily-snapshot`) atualiza as cotações, completa os fechos diários de cada posição e guarda a fotografia da carteira. É agendada na Vercel (22:00 UTC, `crons` em `vite.config.ts`), com o GitHub Actions de reserva (21:30 UTC, `.github/workflows/daily-snapshot.yml`, que chega a atrasar horas). A fotografia fica com a data do último agendamento das 21:30 UTC, corra a tarefa à hora que correr, e repetir atualiza as mesmas linhas. Só o HTTP 200 é sucesso: 207 quer dizer que nada, ou só parte, ficou gravado.

**Fechos diários (`asset_price_history`).** Um fecho por ativo e dia, na moeda da cotação (GBp já em GBP), vindo do Yahoo. A primeira sincronização guarda 400 dias; as seguintes só os dias em falta (revendo os últimos 5). Corre ao abrir a app, na tarefa diária e antes do resumo das 9h; nunca apaga fechos. Alimenta os minigráficos e as variações 1D/1S/1M/1A das tabelas, o mapa de calor do dashboard, o resumo das 9h, a comparação em base 100 (Desempenho) e o gráfico de preço da ficha de cada posição (que só pede ao Yahoo os intervalos mais longos do que o guardado).

**FIRE realista.** O aporte usado é a média dos últimos 12 meses completos (compras menos vendas e dividendos, mais o capital P2P); o valor previsto só conta com menos de 6 meses de histórico. Se o retorno escolhido passar de 7 % real, as contas usam o histórico (5 % real) e o escolhido fica na tabela de cenários. O que está guardado não muda.

**Cópia de segurança.** Aos domingos (20:17 UTC, `.github/workflows/backup.yml`) a app lê as tabelas e os relatórios do IRS guardados no bucket `tax-documents` (até 40 MB no total, dos anos mais recentes para os mais antigos), cifra tudo com a `BACKUP_PASSPHRASE` (AES-256-GCM) e guarda o ficheiro no Vercel Blob privado `portefolio-backups`, fora do Supabase. Relê e confirma cada cópia e guarda as 12 mais recentes. Para recuperar: descarregar o `.ptbk` em _Vercel > Storage_ e correr `node scripts/abrir-copia.mjs <copia.ptbk> <saida.json>`; o JSON traz as linhas de cada tabela e os relatórios saem para a pasta `<saida>-ficheiros`. Um HTTP 207 quer dizer que a cópia ficou guardada, mas sem algum desses ficheiros. Uma tabela nova tem de entrar em `src/lib/backup.ts` (há um teste que o exige). **Sem a frase-chave a cópia não abre:** guardá-la também num gestor de palavras-passe.

> ⚠️ Os cálculos fiscais são uma ajuda ao preenchimento, não aconselhamento fiscal. Confirma sempre no Portal das Finanças.

## Stack

- **Frontend:** TanStack Start + TypeScript (strict), React Query, Recharts
- **Backend:** Supabase (Postgres com RLS em todas as tabelas) via server functions com autenticação
- **Alojamento:** Vercel (escalão Hobby, uso pessoal), publicado a partir deste repositório. O snapshot diário e o resumo das 9h são agendados na Vercel, com o GitHub Actions de reserva; a cópia de segurança corre no GitHub Actions.
- Começou no [Lovable](https://lovable.dev); deixou de depender dele (configuração do Vite, agendamento e armazenamento da sessão são agora deste repositório).

## Estrutura

| Pasta                    | Conteúdo                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| `src/lib/*.ts`           | Lógica pura e testada (FIFO, câmbio, dividendos, fiscalidade, performance, formatação PT-PT) |
| `src/lib/*.functions.ts` | Server functions (cada uma exige sessão; os dados ficam protegidos por RLS)                  |
| `src/lib/*.server.ts`    | Acesso a fontes externas (Yahoo Finance, justETF, Financial Times) com timeout e retry       |
| `src/lib/valuation/`     | Motor de avaliação de empresas (puro e testado) e recolha dos dados públicos (`*.server.ts`) |
| `src/routes/`            | Páginas (TanStack Router)                                                                    |
| `supabase/migrations/`   | Migrações da base de dados da app (fonte de verdade; ver abaixo)                             |

Convenções: valores em EUR guardados em `numeric`; datas `YYYY-MM-DD` no fuso de Lisboa (`lib/dates.ts`); números lidos com `parseNumberPt` (aceita `1.234,56`); apresentação com `formatEUR`, `formatPercent` e `formatDatePt` (dd/mm/aaaa).

## Base de dados e migrações

A app usa o projeto Supabase **externo** `azekwmamjovoguauncrg` (definido em `vite.config.ts`), não a base da Lovable Cloud.

- **`supabase/migrations/` é a fonte de verdade** dessa base. Cada ficheiro tem de ter **exatamente** a versão registada no Supabase (`supabase_migrations.schema_migrations`; ver `list_migrations`). O `apply_migration` regista a hora a que a migração é aplicada, por isso o nome do ficheiro faz-se depois, com essa versão. Se faltar um ficheiro, o check do Supabase no GitHub falha com "Remote migration versions not found".
- A antiga pasta `drizzle/` (migrações da base da Lovable Cloud, que não guarda os dados da carteira) foi removida, com as dependências `drizzle-kit`, `drizzle-orm` e `postgres`.
- **`supabase/functions/sync-etf-holdings/`** é a Edge Function do botão "Sincronizar com gestoras". Corre com a sessão do utilizador e publica-se à parte no projeto externo (`deploy_edge_function`, `verify_jwt = true`); o ficheiro no repositório tem de ficar igual ao publicado. Gestoras com lista completa: **iShares**, **Vanguard**, **Xtrackers**, **Global X** e **VanEck**. A iShares é lida da API de produto do site (`ishares.ts`, com testes), porque o CSV `latest-holdings.csv` deixou de funcionar (detetado a 23/12/2026: HTTP 400 "Unknown site"). A VanEck só mostra a composição depois de um aviso de investidor: a função envia os cookies de "investidor particular em Portugal", que o utilizador autorizou a 15/10/2026. No Excel da Xtrackers (DWS) as ações vêm com o tipo "Equities"; a leitura está em `dws.ts`, com testes. A BNP Paribas tem a ficha do fundo avariada no próprio site (certificado TLS errado e 403) e a WisdomTree bloqueia pedidos automáticos (Cloudflare). Por isso a composição destes dois ETFs foi carregada à mão a 15/10/2026: a da WisdomTree a partir do CSV do site (`manager_slug = 'wisdomtree'`) e a da BNP a partir do relatório anual, com as posições a 31/12/2025 (`manager_slug = 'bnpparibas'`). O sync não lhes toca; para os atualizar, volta a carregar-se um ficheiro novo.
- Todas as tabelas têm RLS: cada utilizador só lê e escreve as suas linhas (`auth.uid() = user_id`).

## Desenvolvimento local

Precisas de [Bun](https://bun.sh) (ou Node.js + npm):

```sh
git clone <url-deste-repositório>
cd Portefolio-Tracker
bun install
bun run dev
```

Verificações (as mesmas da CI):

```sh
bun run lint          # ESLint
bunx tsc --noEmit     # tipos
bun run test          # Vitest
bun audit             # vulnerabilidades das dependências
```

## Auditoria

O relatório da auditoria de código, dados e funcionalidade está em [docs/AUDITORIA-CODIGO.md](docs/AUDITORIA-CODIGO.md) (07/10/2026) e em [docs/AUDITORIA-2026-10-30.md](docs/AUDITORIA-2026-10-30.md).

## Publicação (Vercel + GitHub Actions)

Cada `push` ao `main` volta a publicar sozinho. Configuração única:

**1. Vercel** — _Add New > Project_, importar este repositório. O Nitro deteta a Vercel e gera o formato certo (Node 22); o _Build Command_ é `bun run build` e o _Install Command_ `bun install --frozen-lockfile` (se a Vercel não detetar o Bun sozinha). Em _Settings > Environment Variables_ (Production e Preview):

| Variável                                 | Para quê                                                                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EXTERNAL_SUPABASE_SERVICE_KEY`          | Chave de serviço do Supabase (`sb_secret_…`), usada pelas três tarefas agendadas: snapshot diário, resumo das 9h e cópia de segurança. **Segredo: nunca no repositório.** |
| `CRON_SECRET`                            | Segredo que autentica os pedidos dos agendamentos (gera um valor longo e aleatório).                                                                                      |
| `CRON_SECRET_PREVIOUS`                   | Opcional. O valor antigo do `CRON_SECRET` enquanto se roda o segredo; são aceites os dois.                                                                                |
| `BACKUP_PASSPHRASE`                      | Frase-chave (mínimo 16 caracteres) que cifra a cópia de segurança semanal. **Segredo**; guardar também fora da Vercel. Sem ela a cópia falha e o GitHub avisa.            |
| `FINNHUB_API_KEY`                        | Opcional. Chave gratuita do [Finnhub](https://finnhub.io) para o cartão "Próximos resultados".                                                                            |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Opcional. Par de chaves das notificações push (resumo das 9h): `npx web-push generate-vapid-keys`. **A privada é segredo** (marcar como _Sensitive_).                     |
| `VAPID_SUBJECT`                          | Opcional. Contacto VAPID; por omissão o endereço de produção.                                                                                                             |
| `ANTHROPIC_API_KEY`                      | Opcional. Liga o assistente de perguntas (botão flutuante, Ctrl/⌘+J) à API paga da Anthropic; sem ela usa o AI Gateway da Vercel, sem chave, pelo token OIDC.             |
| `ANTHROPIC_WORKSPACE_ID`                 | Opcional. Só se a chave da API não estiver associada a um workspace da consola.                                                                                           |
| `AI_GATEWAY_API_KEY`                     | Opcional. Só para usar o AI Gateway fora da Vercel.                                                                                                                       |
| `ASSISTANT_MODEL`                        | Opcional. Modelo do assistente; por omissão `anthropic/claude-haiku-5.5` no Gateway e `claude-haiku-5-5` na API da Anthropic.                                             |

O URL e a chave pública (`publishable`) do Supabase estão em `vite.config.ts` e não precisam de configuração.

**2. GitHub** — _Settings > Secrets and variables > Actions_: variável `SITE_URL` (endereço da app, sem barra final) e segredo `CRON_SECRET` (o mesmo valor da Vercel). Para testar: _Actions > Snapshot diário > Run workflow_; só o HTTP 200 conta como sucesso. Este agendamento é a reserva do da Vercel.

**3. Supabase** — _Authentication > URL Configuration_: pôr o endereço da app em _Site URL_ e nos _Redirect URLs_, senão o login e os emails de confirmação falham.

Para ver o resultado de uma branch antes de a juntar ao `main`, a Vercel cria um _preview_ por branch.

## Design system

Tudo em PT-PT, com formatação europeia (`1 448,40 €`, `12,5 %`, `dd/mm/aaaa`) vinda de `src/lib/format.ts`; nunca formatar valores à mão.

| Peça                                         | Onde                                                             | Notas                                                                                                                                                                                                                             |
| -------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tokens (cores, raios, gráficos `chart-1..8`) | `src/styles.css`                                                 | `:root` = claro, `.dark` = escuro; usar `var(--color-…)`, sem cores fixas                                                                                                                                                         |
| Tema claro / escuro / automático             | `src/components/theme.tsx`                                       | guardado em `localStorage` (`pt-theme`), sem flash inicial                                                                                                                                                                        |
| Tipo de letra                                | `src/styles.css`                                                 | Archivo (em `src/assets/fonts`; eixos de peso e largura, `font-display` nos títulos e valores), algarismos alinhados em toda a app; só os tamanhos `xs`, `sm`, `base`, `xl`, `2xl`, `4xl` e `hero` (um teste impede `text-[…px]`) |
| Componentes base                             | `src/components/ui-bits.tsx`                                     | `Segmented` (único seletor de período/vista), `Card`, `MetricCard`, `Badge`, `Button`, `Field`, `Modal`, `EmptyState`, `ErrorState`, `useConfirm` (confirmações destrutivas)                                                      |
| Tabelas                                      | `src/components/data-table.tsx`                                  | ordenação, pesquisa, colunas configuráveis, cabeçalho fixo, paginação, colunas presas (`sticky`), clique na linha (`onRowClick`), lista compacta em mobile (`renderCard`)                                                         |
| Gráficos                                     | `src/components/chart-kit.tsx`                                   | `ChartFrame` (vazio/loading), `ChartTooltip`, `ChartLegend`, `GainBand` (faixa de ganho/perda), eixos e grelha uniformes; valor da carteira sempre a dourado, capital investido sempre cinzento tracejado                         |
| Navegação                                    | `src/components/nav-config.ts`                                   | sidebar, barra inferior mobile, pesquisa global (Ctrl/⌘+K), atalhos (`?`)                                                                                                                                                         |
| Modo privado                                 | `src/components/private-mode.tsx`                                | esconde valores; passar `hidden` aos formatadores                                                                                                                                                                                 |
| PWA                                          | `public/manifest.webmanifest`                                    | instalável; o service worker (`public/sw.js`) só trata das notificações push, sem cache offline de dados financeiros                                                                                                              |
| Painel principal                             | `on-brand` em `src/styles.css`                                   | preto com a linha a dourado nos dois temas; redefine os tokens só lá dentro                                                                                                                                                       |
| Indicadores                                  | `metric-row` em `src/styles.css`                                 | `MetricCard` lado a lado num só painel; os filhos enchem a última linha                                                                                                                                                           |
| Símbolos                                     | `brand-mark.tsx`, `asset-avatar.tsx`                             | o da app (igual aos ícones de `public/`) e o de cada ativo, na cor da classe                                                                                                                                                      |
| Movimento                                    | `sliding-thumb.tsx`, `use-count-up.ts`, `chart-draw`, `bar-grow` | só quando mostra o que mudou; tudo parado com «reduzir movimento»                                                                                                                                                                 |

Regras: foco visível sempre; contraste AA; números com a classe `num`; erros de formulário junto ao campo (`Field error`); `min-w-0` em filhos de grelhas para evitar overflow em mobile.
