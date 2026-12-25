import { dateXAxis, formatChartTooltipDate } from "@/lib/chart-dates";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Activity } from "lucide-react";
import {
  Area,
  AreaChart,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Customized,
} from "recharts";
import { listAssets, listDividends, listTransactions } from "@/lib/portfolio.functions";
import { listPortfolioSnapshots } from "@/lib/snapshots.functions";
import { type PeriodKey, PERIOD_LABELS, periodRange, todayISO } from "@/lib/dashboard";
import { benchmarkComparison, type BenchmarkScope } from "@/lib/benchmark";
import { getSp500Prices } from "@/lib/benchmark.functions";
import { BenchmarkCard } from "@/components/benchmark-card";
import {
  METHODOLOGY_LABELS,
  buildLedgerSeries,
  contributionByAsset,
  drawdown,
  performanceByClass,
  returnsByClass,
  periodPerformance,
  buildSnapshotSeries,
  capitalEvolution,
  classStackSeries,
  valuationsFromSnapshots,
  type PerfTransaction,
  type SnapshotPoint,
} from "@/lib/performance";
import {
  assetCurrentValue,
  CLASS_LABELS,
  CLASS_ORDER,
  isOpenPosition,
  type Asset,
  type AssetClass,
} from "@/lib/portfolio-types";
import type { DividendRecord } from "@/lib/dividends";
import { formatEURCompact, formatPct } from "@/lib/format";
import { usePrivateMode } from "@/components/private-mode";
import {
  Card as UiCard,
  EmptyState,
  MetricCard,
  PageHeader,
  Segmented,
} from "@/components/ui-bits";
import { CompareAssets } from "@/components/compare-assets";
import {
  AXIS_LINE,
  AXIS_TICK,
  CLASS_COLOR,
  ChartFrame,
  ChartLegend,
  ChartTooltip,
  GainBand,
  GRID_PROPS,
  INVESTED_COLOR,
  INVESTED_DASH,
  VALUE_COLOR,
  VALUE_VS_INVESTED_LEGEND,
} from "@/components/chart-kit";
import { cn } from "@/lib/utils";
import { privateEUR } from "@/components/private-value";

export const Route = createFileRoute("/_authenticated/performance")({
  head: () => ({
    meta: [
      { title: "Desempenho — Portefólio Tracker" },
      {
        name: "description",
        content:
          "Análise histórica do portefólio: retorno absoluto e percentual, TWR, MWR, contribuição por ativo, desempenho por classe e queda máxima.",
      },
      { property: "og:title", content: "Desempenho — Portefólio Tracker" },
      {
        property: "og:description",
        content: "Retorno, contribuição por ativo e desempenho por classe do teu portefólio.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PerformancePage,
});

const PERIOD_OPTIONS = (["today", "month", "ytd", "1y", "all"] as PeriodKey[]).map((p) => ({
  value: p,
  label: PERIOD_LABELS[p],
}));

const STACK_MODES: { value: "value" | "weight"; label: string }[] = [
  { value: "value", label: "Valor" },
  { value: "weight", label: "Peso %" },
];

/** Cartão da página: título, nota e ações, sobre o Card do design system. */
function Card({
  title,
  note,
  actions,
  children,
}: {
  title: string;
  note?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <UiCard title={title} description={note} action={actions}>
      {children}
    </UiCard>
  );
}

const pct = (v: number | null) => (v == null ? "Dados não disponíveis" : formatPct(v, 2));
/** Versão curta para colunas de tabela; o motivo da indisponibilidade vai no title. */
const shortPct = (v: number | null) => (v == null ? "—" : formatPct(v, 1));

function PerformancePage() {
  const { hidden } = usePrivateMode();
  const [period, setPeriod] = useState<PeriodKey>("all");

  const assetsQ = useQuery({ queryKey: ["assets"], queryFn: () => listAssets() });
  const txQ = useQuery({ queryKey: ["transactions"], queryFn: () => listTransactions({}) });
  const divQ = useQuery({ queryKey: ["dividends"], queryFn: () => listDividends() });
  const snapQ = useQuery({
    queryKey: ["portfolio-snapshots"],
    queryFn: () => listPortfolioSnapshots(),
  });

  const assets = useMemo(() => (assetsQ.data ?? []) as Asset[], [assetsQ.data]);
  const transactions = useMemo(() => (txQ.data ?? []) as PerfTransaction[], [txQ.data]);
  const dividends = useMemo(() => (divQ.data ?? []) as DividendRecord[], [divQ.data]);
  const snapshots = useMemo(() => snapQ.data ?? [], [snapQ.data]);
  // Valorizações reais da carteira (fotografias diárias) para TWR e drawdown.
  const valuations = useMemo(() => valuationsFromSnapshots(snapshots, "total"), [snapshots]);
  const loading = assetsQ.isLoading || txQ.isLoading || divQ.isLoading;

  const range = useMemo(() => periodRange(period), [period]);

  const perf = useMemo(
    () => periodPerformance(assets, transactions, dividends, range, valuations),
    [assets, transactions, dividends, range, valuations],
  );
  const series = useMemo(
    () => buildLedgerSeries(transactions, dividends),
    [transactions, dividends],
  );
  const contributions = useMemo(
    () => contributionByAsset(assets, transactions, dividends, range),
    [assets, transactions, dividends, range],
  );
  const classes = useMemo(
    () => performanceByClass(assets, dividends, range),
    [assets, dividends, range],
  );
  const classReturns = useMemo(
    () =>
      new Map(
        returnsByClass(assets, transactions, dividends, snapshots, range).map((r) => [r.class, r]),
      ),
    [assets, transactions, dividends, snapshots, range],
  );
  const [benchScope, setBenchScope] = useState<BenchmarkScope>("total");
  const firstTradeDate = useMemo(
    () =>
      transactions.reduce<string | null>((min, t) => {
        const d = t.traded_at.slice(0, 10);
        return min == null || d < min ? d : min;
      }, null),
    [transactions],
  );
  const sp500Q = useQuery({
    queryKey: ["sp500-prices", firstTradeDate],
    queryFn: () => getSp500Prices({ data: { from: firstTradeDate! } }),
    enabled: firstTradeDate != null,
    staleTime: 6 * 60 * 60 * 1000,
  });
  const benchmark = useMemo(
    () =>
      benchmarkComparison(
        assets,
        transactions,
        dividends,
        todayISO(),
        snapshots,
        benchScope,
        sp500Q.data ?? null,
      ),
    [assets, transactions, dividends, snapshots, benchScope, sp500Q.data],
  );
  // Drawdown só é calculável sobre séries reais de valor de mercado.
  const dd = useMemo(() => drawdown(valuations), [valuations]);
  const [snapScope, setSnapScope] = useState<string>("class:etf");
  const snapSeries = useMemo(
    () => buildSnapshotSeries(snapshots, snapScope),
    [snapshots, snapScope],
  );
  // Âmbitos com fotografias: carteira toda e cada classe, na ordem canónica.
  const snapScopes = useMemo(() => {
    const present = new Set(snapshots.map((s) => s.scope));
    return [
      { value: "total", label: "Carteira toda" },
      ...CLASS_ORDER.filter((c) => present.has(`class:${c}`)).map((c) => ({
        value: `class:${c}`,
        label: CLASS_LABELS[c],
      })),
    ];
  }, [snapshots]);
  const [stackMode, setStackMode] = useState<"value" | "weight">("value");
  const classStack = useMemo(() => classStackSeries(snapshots, range), [snapshots, range]);

  const currentValue = useMemo(
    () => assets.filter(isOpenPosition).reduce((s, a) => s + assetCurrentValue(a), 0),
    [assets],
  );
  const chart = useMemo(
    () =>
      capitalEvolution(series, valuations, currentValue, todayISO())
        .filter((p) => p.date >= range.from && p.date <= range.to)
        .map((p) => ({
          date: p.date,
          "Capital investido": Math.round(p.invested),
          "Valor total": p.value == null ? null : Math.round(p.value),
          "Dividendos acumulados": Math.round(p.dividends),
        })),
    [series, valuations, currentValue, range],
  );

  if (loading) {
    return <p className="text-sm text-muted-foreground">A carregar…</p>;
  }

  if (assets.length === 0 && transactions.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader title="Desempenho" subtitle="Análise histórica do portefólio" />
        <EmptyState
          title="Sem histórico"
          description="Ainda não existem transações registadas para analisar o desempenho."
        />
      </div>
    );
  }

  const tone = (v: number) => (v > 0 ? "positive" : v < 0 ? "negative" : "default");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Desempenho"
        subtitle="Retorno, contribuição e evolução histórica, calculados a partir dos teus movimentos reais"
        actions={
          <Segmented
            label="Período"
            value={period}
            options={PERIOD_OPTIONS}
            onChange={setPeriod}
            className="bg-card"
          />
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Resultado do período"
          value={privateEUR(perf.absolute, hidden)}
          sub={`Retorno simples: ${pct(perf.simplePct)}`}
          tone={tone(perf.absolute)}
        />
        <MetricCard
          label="Não realizado"
          value={privateEUR(perf.unrealized, hidden)}
          sub="Posições abertas"
          tone={tone(perf.unrealized)}
        />
        <MetricCard
          label="Realizado"
          value={privateEUR(perf.realized, hidden)}
          sub="Vendas (FIFO)"
          tone={tone(perf.realized)}
        />
        <MetricCard
          label="Dividendos"
          value={privateEUR(perf.dividends, hidden)}
          sub="Recebidos no período"
          tone={tone(perf.dividends)}
        />
      </div>

      <Card
        title="Evolução por classe"
        note={
          stackMode === "value"
            ? "Valor de mercado de cada classe, empilhado, nas fotografias diárias do período."
            : "Peso de cada classe na carteira ao longo do período (soma 100%)."
        }
        actions={
          <Segmented
            label="Unidade do gráfico"
            value={stackMode}
            options={STACK_MODES}
            onChange={setStackMode}
          />
        }
      >
        <ChartLegend
          className="mb-3"
          items={classStack.classes.map((c: AssetClass) => ({
            label: CLASS_LABELS[c],
            color: CLASS_COLOR[c],
            mark: "area",
          }))}
        />
        <ChartFrame
          label="Valor de mercado de cada classe de ativo ao longo do tempo"
          height={288}
          empty={classStack.points.length < 2}
          emptyLabel="Ainda não há fotografias por classe suficientes neste período."
        >
          <AreaChart
            data={classStack.points}
            stackOffset={stackMode === "weight" ? "expand" : "none"}
          >
            <CartesianGrid {...GRID_PROPS} />
            <XAxis
              dataKey="date"
              tick={AXIS_TICK}
              axisLine={AXIS_LINE}
              tickLine={false}
              {...dateXAxis(classStack.points.map((p) => p.date))}
            />
            <YAxis
              tick={AXIS_TICK}
              axisLine={false}
              tickLine={false}
              width={52}
              tickFormatter={(v: number) =>
                stackMode === "weight" ? formatPct(v * 100, 0) : hidden ? "•" : formatEURCompact(v)
              }
            />
            <Tooltip
              content={
                <ChartTooltip
                  labelFormatter={formatChartTooltipDate}
                  valueFormatter={(v) => privateEUR(v, hidden)}
                />
              }
            />
            {classStack.classes.map((c: AssetClass) => (
              <Area
                key={c}
                type="monotone"
                dataKey={c}
                name={CLASS_LABELS[c]}
                stackId="classes"
                stroke="var(--color-card)"
                strokeWidth={1.5}
                fill={CLASS_COLOR[c]}
                fillOpacity={0.9}
                isAnimationActive={false}
                dot={false}
              />
            ))}
          </AreaChart>
        </ChartFrame>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Retorno ponderado pelo tempo (TWR)"
          note={METHODOLOGY_LABELS["twr"] + " — neutraliza o efeito de aportes e levantamentos."}
        >
          {perf.twr.totalPct != null ? (
            <p className="num text-2xl font-semibold">{pct(perf.twr.totalPct)}</p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Dados não disponíveis — {perf.twr.unavailable ?? "histórico insuficiente"}. São
              necessárias pelo menos duas valorizações reais da carteira.
            </p>
          )}
        </Card>
        <Card
          title="Retorno ponderado pelo capital (MWR / XIRR)"
          note={METHODOLOGY_LABELS["mwr"] + " — considera o momento de cada aporte."}
        >
          {perf.mwr.annualizedPct != null ? (
            <p className="num text-2xl font-semibold">{pct(perf.mwr.annualizedPct)}</p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Dados não disponíveis — {perf.mwr.unavailable ?? "fluxos insuficientes"}.
            </p>
          )}
        </Card>
      </div>

      {transactions.length > 0 && (
        <BenchmarkCard
          comparison={benchmark}
          scope={benchScope}
          onScopeChange={setBenchScope}
          hidden={hidden}
        />
      )}

      <Card
        title="Evolução do capital"
        note="Capital investido e dividendos vêm dos teus movimentos. O valor total (investido + lucro não realizado) vem das fotografias diárias da carteira e do valor de hoje; antes da primeira fotografia não é estimado."
      >
        <ChartLegend
          className="mb-3"
          items={[
            ...VALUE_VS_INVESTED_LEGEND.map((l) =>
              l.label === "Valor de mercado" ? { ...l, label: "Valor total" } : l,
            ),
            { label: "Dividendos acumulados", color: "var(--color-chart-3)", mark: "area" },
          ]}
        />
        <ChartFrame
          label="Evolução do capital investido, do valor total da carteira e dos dividendos acumulados"
          height={288}
          empty={chart.length < 2}
          emptyLabel="Dados não disponíveis para este período."
        >
          <ComposedChart data={chart}>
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
              width={52}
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
            <Customized
              component={<GainBand valueKey="Valor total" investedKey="Capital investido" />}
            />
            <Line
              type="linear"
              dataKey="Capital investido"
              stroke={INVESTED_COLOR}
              strokeWidth={1.5}
              strokeDasharray={INVESTED_DASH}
              dot={false}
              isAnimationActive={false}
            />
            <Area
              type="monotone"
              dataKey="Dividendos acumulados"
              stroke="var(--color-chart-3)"
              fill="var(--color-chart-3)"
              fillOpacity={0.3}
              isAnimationActive={false}
            />
            <Line
              type="linear"
              dataKey="Valor total"
              stroke={VALUE_COLOR}
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
          </ComposedChart>
        </ChartFrame>
      </Card>

      <Card
        title="Comparar ativos (base 100)"
        note="Todos começam em 100 no início do período; cada linha mostra a variação na moeda da sua cotação. O S&P 500 é o SXR8 em EUR."
      >
        <CompareAssets assets={assets} />
      </Card>

      <Card
        title="Valor de mercado vs. capital investido"
        note="Lucro não realizado = valor de mercado − investido, em cada fotografia guardada."
        actions={
          <Segmented
            label="Classe do gráfico"
            value={snapScope}
            options={snapScopes}
            onChange={setSnapScope}
          />
        }
      >
        {snapSeries.length === 0 ? (
          <EmptyState
            title="Ainda sem fotografias"
            description={
              snapScope === "total"
                ? "A carteira toda ganha histórico a partir de hoje: a app guarda uma fotografia por dia, automaticamente."
                : "Ainda não há fotografias guardadas desta classe."
            }
          />
        ) : (
          <>
            <ChartLegend className="mb-3" items={VALUE_VS_INVESTED_LEGEND} />
            <ChartFrame
              label="Valor de mercado, capital investido e lucro não realizado ao longo do tempo"
              height={288}
            >
              <ComposedChart data={snapSeries}>
                <CartesianGrid {...GRID_PROPS} />
                <XAxis
                  dataKey="date"
                  tick={AXIS_TICK}
                  axisLine={AXIS_LINE}
                  tickLine={false}
                  {...dateXAxis(snapSeries.map((p) => p.date))}
                />
                <YAxis
                  tick={AXIS_TICK}
                  axisLine={false}
                  tickLine={false}
                  width={52}
                  tickFormatter={(v: number) => (hidden ? "•" : formatEURCompact(v))}
                />
                <Tooltip
                  content={
                    <ChartTooltip
                      labelFormatter={formatChartTooltipDate}
                      valueFormatter={(v) => privateEUR(v, hidden)}
                      extraRows={(row) => {
                        const u = (row as SnapshotPoint | undefined)?.unrealized;
                        return u == null
                          ? []
                          : [
                              {
                                name: "Lucro não realizado",
                                value: privateEUR(u, hidden),
                                className: u < 0 ? "text-destructive" : "text-success",
                              },
                            ];
                      }}
                    />
                  }
                />
                <Customized
                  component={<GainBand valueKey="marketValue" investedKey="invested" />}
                />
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
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ChartFrame>
          </>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Contribuição por ativo"
          note="Separa valorização latente, realização de vendas (FIFO) e dividendos."
        >
          {contributions.length === 0 ? (
            <p className="text-sm text-muted-foreground">Dados não disponíveis.</p>
          ) : (
            <ul className="space-y-2">
              {contributions.slice(0, 10).map((c) => (
                <li
                  key={c.assetId ?? c.name}
                  className="rounded-lg border border-border/60 px-4 py-2.5"
                >
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium">{c.name}</span>
                    <span className={cn(c.total >= 0 ? "text-success" : "text-destructive")}>
                      {privateEUR(c.total, hidden)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Valorização {privateEUR(c.appreciation, hidden)} · Realizado{" "}
                    {privateEUR(c.realized, hidden)} · Dividendos {privateEUR(c.dividends, hidden)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Desempenho por classe">
          {classes.length === 0 ? (
            <p className="text-sm text-muted-foreground">Dados não disponíveis.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="py-2">Classe</th>
                    <th className="py-2 text-right">Investido</th>
                    <th className="py-2 text-right">Valor</th>
                    <th className="py-2 text-right">Resultado</th>
                    <th className="py-2 text-right" title="Resultado total / capital investido">
                      Retorno
                    </th>
                    <th
                      className="py-2 text-right"
                      title="Retorno ponderado no tempo no período: neutraliza o efeito dos aportes"
                    >
                      TWR
                    </th>
                    <th
                      className="py-2 text-right"
                      title="Retorno anualizado do dinheiro investido, desde o início"
                    >
                      XIRR/ano
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {classes.map((c) => (
                    <tr key={c.class} className="border-t border-border/60">
                      <td className="py-2">{c.label}</td>
                      <td className="num py-2 text-right text-muted-foreground">
                        {privateEUR(c.invested, hidden)}
                      </td>
                      <td className="num py-2 text-right">{privateEUR(c.value, hidden)}</td>
                      <td
                        className={cn(
                          "py-2 text-right",
                          c.totalResult >= 0 ? "text-success" : "text-destructive",
                        )}
                      >
                        {privateEUR(c.totalResult, hidden)}
                      </td>
                      <td className="py-2 text-right">{pct(c.returnPct)}</td>
                      <td
                        className="py-2 text-right"
                        title={classReturns.get(c.class)?.twr.unavailable ?? undefined}
                      >
                        {shortPct(classReturns.get(c.class)?.twr.totalPct ?? null)}
                      </td>
                      <td
                        className="py-2 text-right"
                        title={classReturns.get(c.class)?.mwr.unavailable ?? undefined}
                      >
                        {shortPct(classReturns.get(c.class)?.mwr.annualizedPct ?? null)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Card
        title="Queda máxima (drawdown)"
        note="Máxima queda desde um máximo histórico. Requer série real de valor de mercado."
      >
        {dd.maxPct == null ? (
          <p className="text-sm text-muted-foreground">
            Dados não disponíveis — {dd.unavailable ?? "sem histórico de valorizações"}.
          </p>
        ) : (
          <div className="flex items-center gap-3">
            <Activity className="h-4 w-4 text-muted-foreground" />
            <p className="text-sm">
              Máximo: {pct(dd.maxPct)} · Atual: {pct(dd.currentPct)}
            </p>
          </div>
        )}
      </Card>
    </div>
  );
}
