import { dateXAxis, formatChartTooltipDate } from "@/lib/chart-dates";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { CartesianGrid, ComposedChart, Customized, Line, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import type { PeriodKey, PortfolioSummary } from "@/lib/dashboard";
import type { HeroPoint, PeriodChange } from "@/lib/dashboard-period";
import { formatDatePt, formatEUR, formatEURCompact, formatPercent } from "@/lib/format";
import {
  AXIS_LINE,
  AXIS_TICK,
  ChartFrame,
  ChartLegend,
  ChartTooltip,
  EndLabels,
  GainBand,
  GRID_PROPS,
  INVESTED_COLOR,
  INVESTED_DASH,
  VALUE_COLOR,
  VALUE_VS_INVESTED_LEGEND,
} from "@/components/chart-kit";
import { InfoTip } from "@/components/info-tip";
import { Segmented } from "@/components/ui-bits";
import { Skeleton } from "@/components/ui/skeleton";
import { privateEUR, privateSignedEUR } from "@/components/private-value";

/** À direita fica o espaço para o nome e o valor no fim de cada linha. */
const COMPACT_MARGIN = { top: 8, right: 78, bottom: 0, left: 8 };
const DEFAULT_MARGIN = { top: 5, right: 5, bottom: 5, left: 5 };

const HERO_PERIODS: PeriodKey[] = ["today", "month", "ytd", "1y", "all"];

const HERO_LABELS: Partial<Record<PeriodKey, string>> = {
  today: "Hoje",
  month: "Mês",
  ytd: "Ano",
  "1y": "1 ano",
  all: "Tudo",
};

const SINCE_LABELS: Partial<Record<PeriodKey, string>> = {
  today: "hoje",
  month: "este mês",
  ytd: "este ano",
  "1y": "nos últimos 12 meses",
  all: "desde o início, sobre o investido",
};

/**
 * "Tudo" divide o resultado pelo investido; os outros períodos usam TWR. São contas
 * diferentes com o mesmo aspeto, por isso cada uma diz qual é.
 */
const CHANGE_HELP = {
  all: "Em euros: tudo o que a carteira já rendeu (por realizar, vendas e dividendos líquidos). Em percentagem: esse total a dividir por tudo o que já investiste, sem ter em conta o tempo. Nos outros períodos a percentagem é a rentabilidade ponderada pelo tempo (TWR), por isso não se comparam.",
  period:
    "Em euros: o que a carteira ganhou no período, com os dividendos líquidos e sem contar o dinheiro que puseste ou tiraste (compras, vendas e depósitos no P2P). Em percentagem: rentabilidade ponderada pelo tempo (TWR), que não depende de quando nem de quanto investiste. Por isso as duas podem até ter sinais contrários.",
};

const PERIOD_OPTIONS = HERO_PERIODS.map((p) => ({ value: p, label: HERO_LABELS[p] ?? p }));

/** Ganho ou perda no dia apontado, por baixo dos dois valores. */
function gainRow(p: HeroPoint, hidden: boolean) {
  const gain = p.marketValue - p.invested;
  return [
    {
      name: gain < 0 ? "Perda" : "Ganho",
      value: privateSignedEUR(gain, hidden),
      className: gain < 0 ? "text-destructive" : "text-success",
    },
  ];
}

function Metric({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="num mt-0.5 break-words text-base font-medium">{children}</dd>
    </div>
  );
}

export function DashboardHero({
  period,
  onPeriodChange,
  summary,
  change,
  rangeFrom,
  realizedPeriod,
  series,
  hidden,
}: {
  period: PeriodKey;
  onPeriodChange: (p: PeriodKey) => void;
  summary: PortfolioSummary;
  change: PeriodChange | null;
  /** Início do período (para dizer "desde …" quando o histórico é mais curto). */
  rangeFrom: string;
  realizedPeriod: number;
  series: HeroPoint[];
  hidden: boolean;
}) {
  const compact = useIsMobile();
  const last = series.at(-1);

  const partial = change?.baselineDate && change.baselineDate > rangeFrom;
  const sinceLabel = partial
    ? `desde ${formatDatePt(change?.baselineDate)}`
    : (SINCE_LABELS[period] ?? "");
  const up = (change?.amount ?? 0) >= 0;
  // A percentagem (TWR) pode ter o sinal contrário ao dos euros: cada uma tem a sua seta.
  const pctUp = (change?.pct ?? 0) >= 0;
  const PillIcon = pctUp ? ArrowUpRight : ArrowDownRight;

  // Alternativa textual ao gráfico: de quanto para quanto (sem montantes no modo privado).
  const first = series[0];
  const chartLabel =
    first && last && !hidden
      ? `Valor de mercado de ${formatEUR(first.marketValue)} em ${formatDatePt(first.date)} para ${formatEUR(last.marketValue)} em ${formatDatePt(last.date)}; capital investido de ${formatEUR(first.invested)} para ${formatEUR(last.invested)}.`
      : `Valor de mercado e capital investido, ${series.length} fotografias diárias.`;

  const chart = (
    <ChartFrame
      label={chartLabel}
      height={compact ? 200 : 270}
      empty={series.length < 2}
      emptyLabel="Sem histórico suficiente; as fotografias diárias enchem com o tempo."
    >
      <ComposedChart data={series} margin={compact ? COMPACT_MARGIN : DEFAULT_MARGIN}>
        {!compact && <CartesianGrid {...GRID_PROPS} />}
        <XAxis
          dataKey="date"
          tick={AXIS_TICK}
          axisLine={compact ? false : AXIS_LINE}
          tickLine={false}
          {...dateXAxis(series.map((p) => p.date))}
        />
        <YAxis
          hide={compact}
          orientation="right"
          domain={["auto", "auto"]}
          tick={AXIS_TICK}
          axisLine={false}
          tickLine={false}
          width={64}
          tickFormatter={(v: number) => (hidden ? "•" : formatEURCompact(v))}
        />
        <Tooltip
          content={
            <ChartTooltip
              labelFormatter={formatChartTooltipDate}
              valueFormatter={(v) => privateEUR(v, hidden)}
              extraRows={(row) => gainRow(row as HeroPoint, hidden)}
            />
          }
        />
        <Customized component={<GainBand valueKey="marketValue" investedKey="invested" />} />
        <Line
          type="linear"
          dataKey="invested"
          name="Capital investido"
          stroke={INVESTED_COLOR}
          strokeWidth={1.5}
          strokeDasharray={INVESTED_DASH}
          dot={false}
          isAnimationActive={false}
        />
        <Line
          type="linear"
          dataKey="marketValue"
          name="Valor de mercado"
          stroke={VALUE_COLOR}
          strokeWidth={2}
          strokeLinejoin="round"
          dot={false}
          isAnimationActive={false}
        />
        {compact && last && (
          <Customized
            component={
              <EndLabels
                series={[
                  {
                    dataKey: "marketValue",
                    label: "Valor",
                    value: hidden ? "•••" : formatEURCompact(last.marketValue),
                    color: VALUE_COLOR,
                  },
                  {
                    dataKey: "invested",
                    label: "Investido",
                    value: hidden ? "•••" : formatEURCompact(last.invested),
                    color: INVESTED_COLOR,
                  },
                ]}
              />
            }
          />
        )}
      </ComposedChart>
    </ChartFrame>
  );

  return (
    <section
      aria-label="Valor da carteira"
      className="grid min-w-0 overflow-hidden rounded-xl border border-foreground/[0.11] bg-card shadow-[0_1px_0_rgb(255_255_255/4%)_inset,0_12px_32px_-16px_rgb(0_0_0/60%)] lg:grid-cols-[380px_1fr]"
    >
      <div className="min-w-0 p-5 lg:border-r lg:border-border lg:px-7 lg:py-6">
        <Segmented
          label="Período"
          value={period}
          options={PERIOD_OPTIONS}
          onChange={onPeriodChange}
          fill
        />

        <p className="mt-5 text-sm text-muted-foreground">Valor da carteira</p>
        <p className="num mt-1 break-words text-4xl font-semibold tracking-[-0.02em] lg:text-hero">
          {privateEUR(summary.currentValue, hidden)}
        </p>

        <div className="mt-3 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
          {change ? (
            <>
              <span
                className={cn(
                  "num text-base font-semibold",
                  up ? "text-success" : "text-destructive",
                )}
              >
                {privateSignedEUR(change.amount, hidden)}
              </span>
              {change.pct !== null && (
                <span
                  className={cn(
                    "num inline-flex items-center gap-0.5 rounded-full px-[7px] py-0.5 text-xs font-semibold",
                    pctUp
                      ? "bg-success/[0.14] text-success"
                      : "bg-destructive/[0.14] text-destructive",
                  )}
                >
                  <PillIcon aria-hidden className="h-3 w-3" />
                  <span className="sr-only">{pctUp ? "Subida de " : "Descida de "}</span>
                  {formatPercent(change.pct)}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                {sinceLabel}
                <InfoTip label="Como se calcula esta variação?">
                  {period === "all" ? CHANGE_HELP.all : CHANGE_HELP.period}
                </InfoTip>
              </span>
            </>
          ) : (
            <span className="text-sm text-muted-foreground">
              Sem histórico para calcular a variação neste período.
            </span>
          )}
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border pt-[18px] max-lg:rounded-lg max-lg:border max-lg:gap-0 max-lg:p-0 max-lg:[&>div]:p-3 max-lg:[&>div:nth-child(-n+2)]:border-b max-lg:[&>div:nth-child(odd)]:border-r max-lg:[&>div]:border-border">
          <Metric label="Capital investido">{privateEUR(summary.costBasis, hidden)}</Metric>
          <Metric label="Não realizado">
            <span className={summary.unrealizedPL < 0 ? "text-destructive" : "text-success"}>
              {privateSignedEUR(summary.unrealizedPL, hidden)}
            </span>
          </Metric>
          <Metric label={period === "all" ? "Realizado" : "Realizado no período"}>
            {privateSignedEUR(realizedPeriod, hidden)}
          </Metric>
          <Metric label="Rentabilidade total">
            {summary.totalReturnPct === null ? "Sem dados" : formatPercent(summary.totalReturnPct)}
          </Metric>
        </dl>
      </div>

      <div className="min-w-0 px-2 pb-3 lg:px-6 lg:pb-4 lg:pt-5">
        <div className="hidden flex-wrap items-center gap-x-5 gap-y-1 pb-3 lg:flex">
          <ChartLegend items={VALUE_VS_INVESTED_LEGEND} />
          <span className="ml-auto text-xs text-muted-foreground">fotografias diárias</span>
        </div>
        {chart}
      </div>
    </section>
  );
}

export function DashboardHeroSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="A carregar"
      className="grid overflow-hidden rounded-xl border border-border bg-card lg:grid-cols-[380px_1fr]"
    >
      <div className="space-y-4 p-5 lg:border-r lg:border-border lg:px-7 lg:py-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-12 w-56" />
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-24 w-full" />
      </div>
      <div className="p-3 lg:p-6">
        <Skeleton className="h-[200px] w-full lg:h-[270px]" />
      </div>
    </div>
  );
}
