import { dateXAxis, formatChartTooltipDate } from "@/lib/chart-dates";
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import {
  SP500_ANNUAL_RETURN_PCT,
  SP500_SYMBOL,
  type BenchmarkComparison,
  type BenchmarkScope,
} from "@/lib/benchmark";
import { formatEURCompact, formatNumber, formatPct } from "@/lib/format";
import {
  AXIS_LINE,
  AXIS_TICK,
  ChartFrame,
  ChartLegend,
  ChartTooltip,
  GRID_PROPS,
  INVESTED_COLOR,
  INVESTED_DASH,
  VALUE_COLOR,
} from "@/components/chart-kit";
import { Card, EmptyState, MetricCard, Segmented } from "@/components/ui-bits";
import { Skeleton } from "@/components/ui/skeleton";
import { privateEUR, privateSignedEUR } from "@/components/private-value";

const SCOPES: { value: BenchmarkScope; label: string }[] = [
  { value: "total", label: "Carteira toda" },
  { value: "etf", label: "Só ETFs" },
];

/** Carteira vs. S&P 500 hipotético com os mesmos aportes, nas mesmas datas. */
export function BenchmarkCard({
  comparison,
  scope,
  onScopeChange,
  hidden,
  loading = false,
}: {
  comparison: BenchmarkComparison | null;
  scope: BenchmarkScope;
  onScopeChange: (scope: BenchmarkScope) => void;
  hidden: boolean;
  /** As cotações do índice ainda vêm a caminho: não mostrar já o retorno fixo de reserva. */
  loading?: boolean;
}) {
  const rate = formatNumber(comparison?.annualReturnPct ?? SP500_ANNUAL_RETURN_PCT, 2);
  const market = comparison?.source === "market";
  const label = market ? "S&P 500" : `S&P 500 a ${rate} %`;
  return (
    <Card
      title={market || loading ? "Carteira vs. S&P 500" : `Carteira vs. S&P 500 (${rate} %/ano)`}
      description={
        market || loading
          ? `Os mesmos aportes e vendas, nas mesmas datas, no S&P 500 real: cada aporte compra unidades do ${SP500_SYMBOL} (em EUR, dividendos reinvestidos) ao fecho desse dia. Desde o primeiro movimento, independentemente do período escolhido.`
          : `Os mesmos aportes e vendas, nas mesmas datas, num S&P 500 que rendesse ${rate} % ao ano com dividendos reinvestidos. Desde o primeiro movimento, independentemente do período escolhido.`
      }
      action={
        <Segmented
          label="Âmbito da comparação"
          value={scope}
          options={SCOPES}
          onChange={onScopeChange}
        />
      }
    >
      {loading ? (
        <div aria-busy="true" aria-label="A carregar" className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : comparison ? (
        <BenchmarkBody c={comparison} label={label} hidden={hidden} />
      ) : (
        <EmptyState
          title="Sem movimentos"
          description="Não há compras registadas neste âmbito para comparar."
        />
      )}
    </Card>
  );
}

function BenchmarkBody({
  c,
  label,
  hidden,
}: {
  c: BenchmarkComparison;
  label: string;
  hidden: boolean;
}) {
  const ahead = c.difference >= 0;
  const chart = c.series.map((p) => ({
    date: p.date,
    [label]: Math.round(p.benchmark),
    "Capital investido": Math.round(p.invested),
    Carteira: p.portfolio == null ? null : Math.round(p.portfolio),
  }));
  const months = c.series.filter((p) => p.portfolio != null).length;

  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 md:gap-4">
        <MetricCard
          label="Carteira"
          value={privateEUR(c.portfolio, hidden)}
          sub={<>valor atual + {privateEUR(c.dividends, hidden)} de dividendos recebidos</>}
        />
        <MetricCard
          label={label}
          value={privateEUR(c.benchmark, hidden)}
          sub={<>com {privateEUR(c.invested, hidden)} investidos</>}
        />
        <MetricCard
          label={ahead ? "À frente do S&P 500" : "Atrás do S&P 500"}
          value={<>{privateSignedEUR(c.difference, hidden)}</>}
          sub={c.differencePct == null ? "" : `${formatPct(c.differencePct, 1)} face ao índice`}
          tone={ahead ? "positive" : "negative"}
        />
      </div>

      <ChartLegend
        className="mt-5"
        items={[
          { label: "Carteira", color: VALUE_COLOR },
          { label, color: "var(--color-chart-3)" },
          { label: "Capital investido", color: INVESTED_COLOR, dashed: true },
        ]}
      />
      <ChartFrame
        label="Valor da carteira, do S&P 500 hipotético e capital investido, por mês"
        height={260}
        empty={chart.length < 2}
        emptyLabel="Histórico ainda curto para o gráfico."
        className="mt-3"
      >
        <LineChart data={chart}>
          <CartesianGrid {...GRID_PROPS} />
          <XAxis
            dataKey="date"
            tick={AXIS_TICK}
            axisLine={AXIS_LINE}
            tickLine={false}
            {...dateXAxis(chart.map((p) => p.date))}
          />
          <YAxis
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
              />
            }
          />
          <Line
            type="monotone"
            dataKey={label}
            stroke="var(--color-chart-3)"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="Carteira"
            stroke={VALUE_COLOR}
            strokeWidth={2.5}
            dot={months < 6}
            connectNulls
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="Capital investido"
            stroke={INVESTED_COLOR}
            strokeWidth={1.5}
            strokeDasharray={INVESTED_DASH}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartFrame>
      <p className="mt-3 text-xs text-muted-foreground">
        A linha da carteira usa as fotografias guardadas pela app e o histórico importado de ETFs
        (valor + dividendos recebidos); nos meses sem fotografia não há ponto.{" "}
        {c.source === "market"
          ? `O S&P 500 usa os fechos reais do ${SP500_SYMBOL} na Xetra, já com o câmbio USD/EUR e sem custos de corretagem.`
          : "Sem cotações do S&P 500 neste momento: usa um retorno fixo, sem volatilidade nem câmbio, só como referência simples."}{" "}
        Só entram ativos com movimentos registados (ex.: P2P sem transações fica de fora).
      </p>
    </>
  );
}
