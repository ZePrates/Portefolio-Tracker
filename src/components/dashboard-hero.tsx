import { useState, type ReactNode } from "react";
import { dateXAxis, formatChartMonth } from "@/lib/chart-dates";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import {
  CartesianGrid,
  ComposedChart,
  Customized,
  Line,
  ReferenceDot,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn } from "@/lib/utils";
import { useCountUp } from "@/hooks/use-count-up";
import { useIsMobile } from "@/hooks/use-mobile";
import type { PeriodKey, PortfolioSummary } from "@/lib/dashboard";
import type { HeroPoint, PeriodChange } from "@/lib/dashboard-period";
import { formatDatePt, formatEUR, formatEURCompact, formatPercent } from "@/lib/format";
import {
  AXIS_TICK,
  ChartFrame,
  ChartLegend,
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

/** No telemóvel a linha vai de um lado ao outro do painel; o valor lê-se em cima. */
const COMPACT_MARGIN = { top: 12, right: 10, bottom: 0, left: 14 };
const DEFAULT_MARGIN = { top: 12, right: 0, bottom: 0, left: 12 };

interface DateTickProps {
  x?: number;
  y?: number;
  payload?: { value?: string };
  index?: number;
  visibleTicksCount?: number;
}

/** Datas do eixo: a primeira e a última encostam para dentro, para não saírem cortadas. */
function DateTick({ x = 0, y = 0, payload, index = 0, visibleTicksCount = 0 }: DateTickProps) {
  const last = index > 0 && index === visibleTicksCount - 1;
  return (
    <text
      x={x}
      y={y + 9}
      fontSize={AXIS_TICK.fontSize}
      fill={AXIS_TICK.fill}
      textAnchor={index === 0 ? "start" : last ? "end" : "middle"}
    >
      {formatChartMonth(payload?.value ?? "")}
    </text>
  );
}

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

/** Valor em grande: corre do início do período até ao valor de hoje. */
function RollingValue({ value, from, hidden }: { value: number; from: number; hidden: boolean }) {
  const shown = useCountUp(value, from);
  if (hidden) return <>{privateEUR(value, hidden)}</>;
  return (
    <>
      <span aria-hidden>{formatEUR(shown)}</span>
      <span className="sr-only">{formatEUR(value)}</span>
    </>
  );
}

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 flex-1 basis-36 px-5 py-3.5 lg:px-8 lg:py-5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="num mt-0.5 break-words text-base font-semibold lg:text-xl">{children}</dd>
    </div>
  );
}

/**
 * Painel principal: o valor da carteira e a sua evolução. Passar o rato (ou o
 * dedo) no gráfico troca o valor em grande pelo desse dia.
 */
export function DashboardHero({
  period,
  onPeriodChange,
  summary,
  change,
  rangeFrom,
  realizedPeriod,
  series,
  hidden,
  status,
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
  /** Idade das cotações e botão de atualizar. */
  status?: ReactNode;
}) {
  const compact = useIsMobile();
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const first = series[0];
  const last = series.at(-1);
  const active = activeDate ? series.find((p) => p.date === activeDate) : undefined;
  const marker = active ?? last;

  const partial = change?.baselineDate && change.baselineDate > rangeFrom;
  const sinceLabel = partial
    ? `desde ${formatDatePt(change?.baselineDate)}`
    : (SINCE_LABELS[period] ?? "");
  const up = (change?.amount ?? 0) >= 0;
  // A percentagem (TWR) pode ter o sinal contrário ao dos euros: cada uma tem a sua seta.
  const pctUp = (change?.pct ?? 0) >= 0;
  const PillIcon = pctUp ? ArrowUpRight : ArrowDownRight;
  const activeGain = active ? active.marketValue - active.invested : 0;

  // Alternativa textual ao gráfico: de quanto para quanto (sem montantes no modo privado).
  const chartLabel =
    first && last && !hidden
      ? `Valor de mercado de ${formatEUR(first.marketValue)} em ${formatDatePt(first.date)} para ${formatEUR(last.marketValue)} em ${formatDatePt(last.date)}; capital investido de ${formatEUR(first.invested)} para ${formatEUR(last.invested)}.`
      : `Valor de mercado e capital investido, ${series.length} dias.`;

  const scrub = (state: { activeLabel?: string | number | undefined } | null) => {
    const label = state?.activeLabel;
    setActiveDate(label == null ? null : String(label));
  };
  const stopScrub = () => setActiveDate(null);

  return (
    <section
      aria-label="Valor da carteira"
      className="on-brand min-w-0 overflow-hidden rounded-3xl max-md:-mx-4 max-md:rounded-none"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4 px-5 pt-5 lg:px-8 lg:pt-7">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">
            {active ? `Valor a ${formatDatePt(active.date)}` : "Valor da carteira"}
          </p>
          <p className="num font-display mt-1 break-words text-hero font-semibold">
            {active ? (
              privateEUR(active.marketValue, hidden)
            ) : (
              <RollingValue
                key={period}
                value={summary.currentValue}
                from={first?.marketValue ?? summary.currentValue}
                hidden={hidden}
              />
            )}
          </p>

          <div className="mt-2 flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
            {active ? (
              <>
                <span
                  className={cn(
                    "num text-base font-semibold",
                    activeGain < 0 ? "text-destructive" : "text-success",
                  )}
                >
                  {privateSignedEUR(activeGain, hidden)}
                </span>
                <span className="text-sm text-muted-foreground">sobre o que tinhas investido</span>
              </>
            ) : change ? (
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
                      "num inline-flex items-center gap-0.5 rounded-full bg-background px-2 py-0.5 text-xs font-semibold",
                      pctUp ? "text-success" : "text-destructive",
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
        </div>

        <div className="flex min-w-0 flex-col gap-3 max-lg:w-full lg:items-end">
          {status && <div className="max-lg:order-last">{status}</div>}
          <Segmented
            label="Período"
            value={period}
            options={PERIOD_OPTIONS}
            onChange={onPeriodChange}
            fill
          />
        </div>
      </div>

      <div
        key={period}
        className="chart-draw mt-3 touch-pan-y select-none lg:mt-4 lg:pl-5 lg:pr-4"
        onPointerLeave={stopScrub}
        onTouchEnd={stopScrub}
        onTouchCancel={stopScrub}
      >
        <ChartFrame
          label={chartLabel}
          height={compact ? 210 : 300}
          empty={series.length < 2}
          emptyLabel="Ainda sem histórico. A app guarda um valor por dia e o gráfico aparece a partir do segundo."
        >
          <ComposedChart
            data={series}
            margin={compact ? COMPACT_MARGIN : DEFAULT_MARGIN}
            onMouseMove={scrub}
            onMouseLeave={stopScrub}
          >
            {!compact && <CartesianGrid {...GRID_PROPS} />}
            <XAxis
              dataKey="date"
              tick={<DateTick />}
              axisLine={false}
              tickLine={false}
              {...dateXAxis(series.map((p) => p.date))}
              // A primeira data encosta à esquerda: precisa de mais folga até à seguinte.
              minTickGap={56}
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
            {/* A dica é o próprio valor em grande; aqui fica só a linha vertical. */}
            <Tooltip
              content={() => null}
              cursor={{ stroke: "var(--color-border-strong)", strokeWidth: 1 }}
              isAnimationActive={false}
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
              activeDot={false}
              isAnimationActive={false}
            />
            <Line
              type="linear"
              dataKey="marketValue"
              name="Valor de mercado"
              stroke={VALUE_COLOR}
              strokeWidth={2.5}
              strokeLinejoin="round"
              dot={false}
              activeDot={false}
              isAnimationActive={false}
            />
            {marker && (
              <ReferenceDot
                x={marker.date}
                y={marker.marketValue}
                r={5}
                fill={VALUE_COLOR}
                stroke="var(--color-card)"
                strokeWidth={2}
                ifOverflow="visible"
              />
            )}
          </ComposedChart>
        </ChartFrame>
      </div>

      <ChartLegend items={VALUE_VS_INVESTED_LEGEND} className="px-5 pb-4 pt-2 lg:px-8" />

      <dl className="flex flex-wrap divide-border border-t border-border bg-background/45 max-lg:[&>div:nth-child(odd)]:border-r max-lg:[&>div:nth-child(-n+2)]:border-b lg:divide-x [&>div]:border-border">
        <Metric label="Capital investido">{privateEUR(summary.costBasis, hidden)}</Metric>
        <Metric label="Por realizar">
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
    </section>
  );
}

export function DashboardHeroSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="A carregar"
      className="on-brand overflow-hidden rounded-3xl p-5 max-md:-mx-4 max-md:rounded-none lg:p-8"
    >
      <Skeleton className="h-4 w-32" />
      <Skeleton className="mt-3 h-12 w-64" />
      <Skeleton className="mt-3 h-5 w-40" />
      <Skeleton className="mt-6 h-[210px] w-full lg:h-[300px]" />
      <Skeleton className="mt-6 h-14 w-full" />
    </div>
  );
}
