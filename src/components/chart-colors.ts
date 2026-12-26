import type { AssetClass } from "@/lib/portfolio-types";

export const CHART_COLORS = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
  "var(--color-chart-6)",
  "var(--color-chart-7)",
  "var(--color-chart-8)",
] as const;

/** Cor fixa por classe de ativo (ordem dos tokens chart-1..6). */
export const CLASS_COLOR: Record<AssetClass, string> = {
  etf: CHART_COLORS[0],
  reit: CHART_COLORS[1],
  acao_dividendo: CHART_COLORS[2],
  acao_crescimento: CHART_COLORS[3],
  metal: CHART_COLORS[4],
  p2p: CHART_COLORS[5],
};
