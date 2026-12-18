import type { QueryClient } from "@tanstack/react-query";

/**
 * Todas as queries que dependem de posições, movimentos, cotações ou
 * dividendos. Depois de qualquer alteração à carteira invalida-se esta lista
 * inteira, para nenhum ecrã ficar com números de antes da alteração.
 * Só as queries ativas voltam a ser lidas; as restantes ficam marcadas como
 * desatualizadas e são lidas quando o ecrã delas abrir.
 */
export const PORTFOLIO_QUERY_KEYS = [
  "assets",
  "transactions",
  "dividends",
  "portfolio-snapshots",
  "position",
  "expenses",
  "fire",
  "allocation",
  "exposure",
  "asset-exposure",
  "data-quality",
  "dividend-calendar",
  "earnings-calendar",
  "scramble",
  "tax",
  "tax-documents",
  "month-close",
  // Ações e REITs em carteira para o radar de valor da página Avaliação.
  "valuation-candidates",
  // Gráfico de preço da posição: as ex-dates mudam ao importar dividendos.
  "asset-price-history",
  // Tendências (minigráficos, 1D/1M/1A, mapa de calor): ativos novos ou fechados mudam a lista.
  "price-trends",
  // Comparação em base 100 (Desempenho): a lista de ativos muda com compras e vendas.
  "compare-series",
] as const;

export async function invalidatePortfolio(queryClient: QueryClient): Promise<void> {
  await Promise.all(
    PORTFOLIO_QUERY_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
  );
}
