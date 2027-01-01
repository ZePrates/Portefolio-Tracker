# Roadmap

- [x] Redesenho de janeiro de 2027: painel cobalto com gráfico interativo, tipo de letra Archivo, cores validadas para daltonismo, listas compactas no telemóvel, assistente na barra de topo. Corrige o painel vazio em janeiro e a coluna «1S» que ignorava «escondida por omissão». Sem mudar cálculos nem schema.
- [x] Renovação visual: faixa de ganho/perda nos gráficos de valor, rendimento passivo completo no telemóvel, mapa de calor legível, legenda e seletor únicos em todos os gráficos, tipo de letra Figtree com escala fixa. Sem mudar cálculos nem schema.
- [x] FIRE realista: aporte médio real, retorno histórico quando o escolhido é otimista e intervalo de datas.
- [x] Cópia de segurança semanal cifrada, fora do Supabase. Requer `BACKUP_PASSPHRASE` na Vercel.

- [x] Assistente de perguntas (botão flutuante, Ctrl/⌘+J): ferramentas só de leitura sobre a carteira, dividendos, exposição, metais e histórico; modelo pequeno, histórico só na sessão, desativado em modo privado, sem schema/RLS. Requer `ANTHROPIC_API_KEY` na Vercel.
- [ ] Assistente: confirmação na carteira real (pendente do utilizador no preview) e, se fizer sentido, guardar o histórico numa tabela com RLS.

- [x] Avaliação de ações (inspirada no Holygrail AI da Lucrar.pt, com implementação própria): valor justo por modelos ponderados pelo tipo de empresa, saúde financeira, gestão, REITs, bancos, macro e radar de valor da carteira; dados públicos (Yahoo, BCE, Damodaran jan/2026), sem schema/RLS; motor puro com testes.
- [x] Avaliação: confirmação visual com a carteira real (radar das 32 posições sem erros; ficha de ação, REIT e banco).
- [x] Watchlist na página Avaliação: preço, valor justo (análise leve do radar), potencial, veredito, alertas ⚠ e preço-alvo editável; o resumo das 9h avisa as empresas cujo fecho ficou abaixo do alvo (só percentagens). Tabela `watchlist` com RLS.
- [x] Perfil de investidor: coeficiente de aversão ao risco (A) e utilidade média-variância (Markowitz) aplicada à carteira.
- [ ] ETFs: custos (TER) e comparação lado a lado.

- [x] Notificações push (Android/Chrome): resumo dos dias úteis às 9h de Lisboa com variação do último fecho, quedas ≥ 5 %, ativos que passaram para baixo do preço médio, agenda de dividendos e avisos de dados; tabelas `push_subscriptions` e `notification_log` com RLS. Requer as chaves VAPID na Vercel.
- [ ] Notificações: confirmação no telemóvel real e, se fizer sentido, limites configuráveis na app.

- [x] Resumo fiscal (IRS) segundo o CIRS: exclusão por detenção (art. 43.º/5), englobamento obrigatório e opcional, reporte de menos-valias 5 anos, opções do ano fiscal, arquivo de relatórios oficiais com reconciliação, CSV alargado.
- [ ] Leitor automático dos relatórios XTB/Scramble (quando houver ficheiro real).

- [x] Uniformizar eixos temporais com mês/ano PT-PT e etiquetas mensais/trimestrais; tooltip com data completa quando existe um dia (agregados mensais mantêm mês/ano), sem mudar cálculos; 93 testes e verificação visual em computador/telemóvel com dados de teste.

- [x] FIRE: patamares (Half/Barista, Lean, FIRE, Fat), Coast FIRE (sem mais aportes) e FIRE com 28 % sobre mais-valias, sem schema/RLS; testes, typecheck e build verificados.
- [ ] FIRE: confirmação visual na carteira real (pendente do utilizador no preview).
- [ ] Carteira vs. benchmark real (mesmos aportes em S&P 500/VWCE) na página Desempenho.
- [x] Ficha ETF: "Principais posições" fixa nas 10 maiores (sem "Ver todas", pesquisa ou paginação) + linha de resumo com N e data; cálculos de bastidores inalterados.
- [x] Redesenhar ficha ETF e barras de setores/países; 62 testes e verificação visual com dados de teste, sem schema/RLS.

- [x] Sidebar "Dourado refinado": item ativo com barra dourada + gradiente, separadores limpos, tokens do tema
- [x] Modal do ativo: botões editar/apagar como ícones alinhados com o tema
- [x] Modal do ativo: histórico de movimentos com scroll próprio (header fixo), janela alargada
- [x] Typecheck, lint e CSS compilado verificados (confirmação visual pendente do utilizador no preview)
- [x] Mostrar yield médio no topo de REITs e Ações de Dividendos
- [x] ETFs: composição e exposição exclusivamente pelo JustETF
- [x] Ações de Crescimento em 2.º na barra lateral, logo abaixo de ETFs (2026-10-08)
- [x] Mesma ordem no Simulador, Análise, Dashboard e Desempenho (CLASS_ORDER) + teste que a bloqueia
- [x] Regra de segurança da tabela de perfis na base externa — confirmada no Supabase a 15/10/2026 (security_profiles só de leitura para autenticados; RLS em todas as tabelas)
- [x] Exposição: holdings completas, peso por empresa, cobertura por ETF e sincronização com gestoras sem alterações de schema/RLS
- [x] Corrigir os tipos da base externa sem alterar schema/RLS — pré-visualização compilada sem erros.
- [x] Validar exposição e sincronização na carteira real — 18 de 22 ETFs com lista completa (iShares, Vanguard, Xtrackers) a 15/10/2026; BNP, Global X, VanEck e WisdomTree só com o top 10
