import type { ReactElement, ReactNode } from "react";
import { ResponsiveContainer } from "recharts";
import { gainBandPaths, spreadLabels, type BandPoint } from "@/lib/gain-band";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { AssetClass } from "@/lib/portfolio-types";

/**
 * Kit de gráficos: paleta, eixos, tooltip e estados partilhados por todas as
 * páginas. As cores vêm dos tokens `--chart-*` (claro e escuro) e a mesma
 * classe de ativo tem sempre a mesma cor. A cor nunca é o único portador de
 * informação: as legendas e tooltips trazem sempre nome e valor.
 */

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

/** Valor da carteira: sempre a dourado. */
export const VALUE_COLOR = "var(--color-primary)";
/** Capital investido: referência, por isso neutro e tracejado. */
export const INVESTED_COLOR = "var(--color-muted-foreground)";
export const INVESTED_DASH = "4 4";

export const AXIS_TICK = { fontSize: 12, fill: "var(--color-muted-foreground)" } as const;
export const AXIS_LINE = { stroke: "var(--color-border-strong)" } as const;
export const GRID_PROPS = {
  strokeDasharray: "3 3",
  stroke: "var(--color-border)",
  vertical: false,
} as const;

interface TooltipEntry {
  payload?: unknown;
  name?: string | number;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
}

/**
 * Tooltip uniforme (usa-se com `<Tooltip content={<ChartTooltip … />} />`).
 * Mostra o rótulo formatado em PT-PT e uma linha por série, com nome e valor.
 */
export function ChartTooltip({
  active,
  payload,
  label,
  labelFormatter,
  valueFormatter,
  extraRows,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
  labelFormatter?: (label: string) => string;
  valueFormatter: (value: number, name: string) => ReactNode;
  /** Linhas calculadas a partir do ponto (ex.: o ganho nesse dia). */
  extraRows?: (row: unknown) => Array<{ name: string; value: ReactNode; className?: string }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const title = label != null && label !== "" ? String(label) : null;
  return (
    <div className="min-w-32 rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg">
      {title && (
        <p className="mb-1 font-medium">{labelFormatter ? labelFormatter(title) : title}</p>
      )}
      <ul className="space-y-0.5">
        {payload.map((p, i) => {
          const name = String(p.name ?? p.dataKey ?? "");
          return (
            <li key={`${name}-${i}`} className="flex items-center gap-2">
              <span
                aria-hidden
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: p.color }}
              />
              <span className="text-muted-foreground">{name}</span>
              <span className="num ml-auto font-medium">
                {valueFormatter(Number(p.value), name)}
              </span>
            </li>
          );
        })}
        {extraRows?.(payload[0]?.payload).map((r) => (
          <li key={r.name} className="flex items-center gap-2 border-t border-border pt-1">
            <span className="text-muted-foreground">{r.name}</span>
            <span className={cn("num ml-auto font-medium", r.className)}>{r.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface LegendItem {
  label: ReactNode;
  color: string;
  /** Linha tracejada (referências, como o capital investido). */
  dashed?: boolean;
  /** Forma da marca: linha, área/barra ou ponto. */
  mark?: "line" | "area" | "dot";
  /** Valor ao lado do nome (ex.: a variação no período). */
  value?: ReactNode;
}

/** Legenda única de todos os gráficos: marca com a cor, texto sempre na cor do texto. */
export function ChartLegend({ items, className }: { items: LegendItem[]; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      {items.map((item, i) => (
        <li key={i} className="flex items-center gap-1.5">
          {item.mark === "area" || item.mark === "dot" ? (
            <span
              aria-hidden
              className={cn(
                "shrink-0",
                item.mark === "dot" ? "h-2 w-2 rounded-full" : "h-2.5 w-2.5 rounded-[3px]",
              )}
              style={{ background: item.color }}
            />
          ) : (
            <svg aria-hidden width="18" height="4" className="shrink-0">
              <line
                x1="1"
                y1="2"
                x2="17"
                y2="2"
                stroke={item.color}
                strokeWidth={item.dashed ? 1.5 : 2.5}
                strokeLinecap={item.dashed ? "butt" : "round"}
                strokeDasharray={item.dashed ? INVESTED_DASH : undefined}
              />
            </svg>
          )}
          <span>{item.label}</span>
          {item.value}
        </li>
      ))}
    </ul>
  );
}

/** Legenda comum dos gráficos de valor contra capital investido. */
export const VALUE_VS_INVESTED_LEGEND: LegendItem[] = [
  { label: "Valor de mercado", color: VALUE_COLOR },
  { label: "Capital investido", color: INVESTED_COLOR, dashed: true },
  { label: "Ganho", color: "var(--color-gain-band)", mark: "area" },
  { label: "Perda", color: "var(--color-loss-band)", mark: "area" },
];

/** O que o Recharts passa ao componente de `<Customized>` (só o que aqui se usa). */
interface CustomizedProps {
  formattedGraphicalItems?: Array<{
    item?: { props?: { dataKey?: unknown } };
    props?: { points?: Array<{ x?: number | null; y?: number | null }> };
  }>;
  offset?: { top?: number; height?: number };
}

function pointsOf(props: CustomizedProps, dataKey: string): BandPoint[] {
  const found = props.formattedGraphicalItems?.find((g) => g.item?.props?.dataKey === dataKey);
  return (found?.props?.points ?? []).map((p) => ({ x: p.x ?? 0, y: p.y ?? null }));
}

/**
 * Faixa entre o valor e o capital investido, verde em ganho e vermelha em
 * perda. Usa-se dentro do gráfico, antes das linhas:
 * `<Customized component={<GainBand valueKey="…" investedKey="…" />} />`.
 * As duas séries têm de ser `type="linear"`, para a faixa encostar às linhas.
 */
export function GainBand({
  valueKey,
  investedKey,
  ...chart
}: CustomizedProps & { valueKey: string; investedKey: string }) {
  const { gain, loss } = gainBandPaths(pointsOf(chart, valueKey), pointsOf(chart, investedKey));
  return (
    <g aria-hidden>
      {gain && <path d={gain} fill="var(--color-gain-band)" />}
      {loss && <path d={loss} fill="var(--color-loss-band)" />}
    </g>
  );
}

const LABEL_LINE = 14;

/** Nome e valor no fim de cada linha: substitui a legenda e o eixo em ecrãs estreitos. */
export function EndLabels({
  series,
  ...chart
}: CustomizedProps & {
  series: [EndLabel, EndLabel];
}) {
  const ends = series.map((s) =>
    pointsOf(chart, s.dataKey)
      .filter((p) => p.y != null)
      .at(-1),
  );
  const [a, b] = ends;
  if (!a || !b) return null;
  const top = chart.offset?.top ?? 0;
  const ys = spreadLabels(
    a.y!,
    b.y!,
    LABEL_LINE * 2 + 6,
    top + LABEL_LINE,
    top + (chart.offset?.height ?? 0) - LABEL_LINE,
  );
  return (
    <g fontSize={12}>
      {series.map((s, i) => (
        <g key={s.dataKey}>
          <circle
            cx={ends[i]!.x}
            cy={ends[i]!.y!}
            r={i === 0 ? 4.5 : 3}
            fill={s.color}
            stroke="var(--color-card)"
            strokeWidth={2}
          />
          <text x={ends[i]!.x + 10} y={ys[i]! - 3} fill="var(--color-foreground)">
            {s.label}
          </text>
          <text
            x={ends[i]!.x + 10}
            y={ys[i]! - 3 + LABEL_LINE}
            fill="var(--color-muted-foreground)"
          >
            {s.value}
          </text>
        </g>
      ))}
    </g>
  );
}

export interface EndLabel {
  dataKey: string;
  label: string;
  value: string;
  color: string;
}

/**
 * Moldura de um gráfico: altura fixa (sem saltos de layout), estado de
 * carregamento, estado vazio e descrição textual para leitores de ecrã.
 */
export function ChartFrame({
  label,
  height = 256,
  loading,
  empty,
  emptyLabel = "Sem dados para mostrar.",
  className,
  children,
}: {
  /** Resumo do que o gráfico mostra (lido por leitores de ecrã). */
  label: string;
  height?: number;
  loading?: boolean;
  empty?: boolean;
  emptyLabel?: string;
  className?: string;
  children: ReactElement;
}) {
  return (
    <div
      role="img"
      aria-label={label}
      aria-busy={loading || undefined}
      className={cn("w-full", className)}
      style={{ height }}
    >
      {loading ? (
        <Skeleton className="h-full w-full" />
      ) : empty ? (
        <p className="grid h-full place-items-center px-4 text-center text-sm text-muted-foreground">
          {emptyLabel}
        </p>
      ) : (
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      )}
    </div>
  );
}
