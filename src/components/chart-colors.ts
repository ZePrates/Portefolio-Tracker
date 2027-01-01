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

/** Cor de preenchimento de áreas e barras: a cor da série, translúcida. */
export const chartFill = (color: string) =>
  `color-mix(in oklab, ${color} var(--chart-fill), transparent)`;

/** Contorno das áreas e barras: separa-as sem chamar a atenção. */
const chartEdge = (color: string) => `color-mix(in oklab, ${color} var(--chart-edge), transparent)`;

/** Barra ou área do Recharts: preenchimento translúcido e contorno fino na cor da série. */
export const chartPaint = (color: string) => ({
  fill: chartFill(color),
  stroke: chartEdge(color),
  strokeWidth: 1,
  // O Recharts aplica 0,6 às áreas por omissão; a transparência já vem da cor.
  fillOpacity: 1,
});

/** O mesmo aspeto em HTML (barras de proporção e marcas da legenda). */
export const chartSwatch = (color: string) => ({
  background: chartFill(color),
  boxShadow: `inset 0 0 0 1px ${chartEdge(color)}`,
});
