import { dateXAxis, formatChartTooltipDate } from "@/lib/chart-dates";
import { Link } from "@tanstack/react-router";
import { Bar, BarChart, Cell, LabelList, Tooltip, XAxis } from "recharts";
import { useMemo } from "react";
import type { ProjectedDividend } from "@/lib/dividend-calendar";
import { todayISO } from "@/lib/dashboard";
import { formatDayMonthPt, formatEUR, formatMonthPt, formatPct } from "@/lib/format";
import { useIsMobile } from "@/hooks/use-mobile";
import { InfoTip } from "@/components/info-tip";
import { Card } from "@/components/ui-bits";
import {
  AXIS_LINE,
  AXIS_TICK,
  ChartFrame,
  ChartTooltip,
  VALUE_COLOR,
  chartPaint,
} from "@/components/chart-kit";
import { privateEUR } from "@/components/private-value";

const MONTHS_SHOWN = 12;
const UPCOMING_SHOWN = 4;

/** Os últimos `count` meses (aaaa-mm) até ao mês de `today`, com 0 onde não houve pagamentos. */
function lastMonths(byMonth: Array<{ key: string; amount: number }>, today: string, count: number) {
  const amounts = new Map(byMonth.map((m) => [m.key, m.amount]));
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  const keys: string[] = [];
  for (let i = 0; i < count; i++) {
    keys.unshift(`${y}-${String(m).padStart(2, "0")}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return keys.map((key) => ({ key, amount: amounts.get(key) ?? 0 }));
}

function Metric({
  label,
  children,
  big,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  big?: boolean;
  /** Explicação que abre ao tocar no "i" (ou ao passar o rato). */
  hint?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">
        {label}
        {hint && (
          <InfoTip label={`O que é «${label}»?`} className="ml-1">
            {hint}
          </InfoTip>
        )}
      </dt>
      <dd
        className={
          big
            ? "num font-display mt-0.5 break-words text-2xl font-semibold lg:text-4xl"
            : "num mt-0.5 break-words text-base font-medium"
        }
      >
        {children}
      </dd>
    </div>
  );
}

/** Valor escrito só sobre a barra do mês atual (as outras leem-se na dica). */
function LastBarLabel({
  x = 0,
  y = 0,
  width = 0,
  value = 0,
  index,
  lastIndex,
  hidden,
}: {
  x?: number;
  y?: number;
  width?: number;
  value?: number;
  index?: number;
  lastIndex: number;
  hidden: boolean;
}) {
  // No modo privado `privateEUR` devolve HTML, que não existe dentro de um SVG: sem rótulo.
  if (hidden || index !== lastIndex || !(value > 0)) return null;
  return (
    <text
      x={Number(x) + Number(width)}
      y={Number(y) - 6}
      textAnchor="end"
      fontSize={12}
      fontWeight={500}
      fill="var(--color-foreground)"
    >
      {formatEUR(value)}
    </text>
  );
}

export function PassiveIncomeCard({
  byMonth,
  last12,
  yieldOnCost,
  forwardYieldOnCost,
  sinceStart,
  upcoming,
  hidden,
}: {
  byMonth: Array<{ key: string; amount: number }>;
  last12: number;
  yieldOnCost: number | null;
  forwardYieldOnCost: number | null;
  sinceStart: number;
  /** Pagamentos projetados (estimativa); `undefined` enquanto carrega. */
  upcoming: ProjectedDividend[] | undefined;
  hidden: boolean;
}) {
  const compact = useIsMobile();
  const today = todayISO();
  const months = useMemo(() => lastMonths(byMonth, today, MONTHS_SHOWN), [byMonth, today]);
  const next = useMemo(
    () =>
      (upcoming ?? [])
        .filter((e) => e.paymentDate >= today)
        .sort((a, b) => a.paymentDate.localeCompare(b.paymentDate))
        .slice(0, UPCOMING_SHOWN),
    [upcoming, today],
  );
  const hasHistory = byMonth.length > 0;
  const chartLabel = `Dividendos e juros recebidos por mês, últimos ${MONTHS_SHOWN} meses${
    hidden
      ? "."
      : `: ${months.map((m) => `${formatMonthPt(m.key)} ${formatEUR(m.amount)}`).join(", ")}.`
  }`;

  return (
    <Card
      headingLevel={2}
      title="Rendimento passivo"
      action={
        <Link
          to="/dividendos"
          className="inline-flex min-h-11 sm:min-h-6 items-center text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          Ver dividendos
        </Link>
      }
    >
      <div className="grid gap-6 lg:gap-7 lg:grid-cols-[200px_1fr_280px]">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 lg:block lg:space-y-4">
          <Metric label="Últimos 12 meses" big>
            {privateEUR(last12, hidden)}
          </Metric>
          <Metric
            label="Yield sobre o custo"
            hint="Dividendos líquidos recebidos nos últimos 12 meses, só de REITs e ações de dividendos. Inclui só o período em que detiveste as posições — subestima se compraste recentemente."
          >
            {yieldOnCost === null ? "Sem dados" : formatPct(yieldOnCost, 1)}
          </Metric>
          <Metric
            label="Yield estimado"
            hint="Estimativa prospetiva e bruta, a partir do yield anual de mercado, só de REITs e ações de dividendos."
          >
            {forwardYieldOnCost === null ? "Sem dados" : formatPct(forwardYieldOnCost, 1)}
          </Metric>
          <Metric label="Desde o início">{privateEUR(sinceStart, hidden)}</Metric>
        </dl>

        <div className="min-w-0">
          <ChartFrame
            label={chartLabel}
            height={compact ? 170 : 260}
            empty={!hasHistory}
            emptyLabel="Ainda não há dividendos nem juros recebidos."
          >
            <BarChart data={months} margin={{ top: 20, right: 0, bottom: 0, left: 0 }}>
              <XAxis
                dataKey="key"
                tick={AXIS_TICK}
                axisLine={AXIS_LINE}
                tickLine={false}
                {...dateXAxis(months.map((p) => p.key))}
              />
              <Tooltip
                cursor={{ fill: "var(--color-accent)", opacity: 0.4 }}
                content={
                  <ChartTooltip
                    labelFormatter={formatChartTooltipDate}
                    valueFormatter={(v) => privateEUR(v, hidden)}
                  />
                }
              />
              <Bar
                dataKey="amount"
                name="Rendimento"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              >
                <LabelList
                  dataKey="amount"
                  content={<LastBarLabel lastIndex={months.length - 1} hidden={hidden} />}
                />
                {months.map((m, i) => (
                  <Cell
                    key={m.key}
                    {...chartPaint(VALUE_COLOR)}
                    fillOpacity={i === months.length - 1 ? 1 : 0.85}
                    strokeOpacity={i === months.length - 1 ? 1 : 0.85}
                  />
                ))}
              </Bar>
            </BarChart>
          </ChartFrame>
        </div>

        <div className="min-w-0">
          <h3 className="mb-2 text-sm font-medium text-muted-foreground">
            Próximos rendimentos <span className="font-normal">(estimativa)</span>
          </h3>
          {upcoming === undefined ? (
            <p className="py-3 text-sm text-muted-foreground">A carregar…</p>
          ) : next.length === 0 ? (
            <p className="py-3 text-sm text-muted-foreground">Sem pagamentos previstos.</p>
          ) : (
            <ul>
              {next.map((e) => (
                <li
                  key={`${e.assetId}-${e.paymentDate}`}
                  className="flex min-h-11 items-center gap-3 border-b border-foreground/5 py-1.5 last:border-b-0"
                >
                  <span className="num grid h-10 w-10 shrink-0 place-items-center rounded-md bg-foreground/5 text-xs font-medium">
                    {formatDayMonthPt(e.paymentDate)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm" title={e.assetName}>
                    {e.assetName}
                  </span>
                  <span className="num shrink-0 text-sm font-medium">
                    {privateEUR(e.net, hidden)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Card>
  );
}
