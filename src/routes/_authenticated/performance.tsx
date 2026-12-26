import { dateXAxis, formatChartTooltipDate } from "@/lib/chart-dates";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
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
  buildLedgerSeries,
  contributionByAsset,
  drawdown,
  performanceByClass,
  returnsByClass,
  periodPerformance,
  buildSnapshotSeries,
  capitalEvolution,
  classStackSeries,
  returnIndex,
  twrFlows,
  valuationsFromSnapshots,
  type AssetContribution,
  type ClassPerformance,
  type ClassReturns,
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
import { formatDatePt, formatEURCompact, formatPct, formatTimePt } from "@/lib/format";
import { usePrivateMode } from "@/components/private-mode";
import {
  Card as UiCard,
  Button,
  EmptyState,
  ErrorState,
  KpiGridSkeleton,
  MetricCard,
  PageHeader,
  Segmented,
} from "@/components/ui-bits";
import { InfoTip } from "@/components/info-tip";
import { Skeleton } from "@/components/ui/skeleton";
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
import { privateEUR, privateSignedEUR } from "@/components/private-value";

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
    () => performanceByClass(assets, dividends, range, undefined, transactions),
    [assets, dividends, range, transactions],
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
  // Mede-se no índice de rentabilidade: no valor da carteira, os aportes escondem parte da queda.
  const dd = useMemo(
    () => drawdown(returnIndex(valuations, twrFlows(transactions, dividends))),
    [valuations, transactions, dividends],
  );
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
  // Em "Peso %" o próprio ponto passa a percentagem, para o tooltip dizer o mesmo que o eixo.
  const stackPoints = useMemo(() => {
    if (stackMode === "value") return classStack.points;
    return classStack.points.map((p) => {
      const total = classStack.classes.reduce((s, c) => s + (p[c] ?? 0), 0);
      return {
        date: p.date,
        ...Object.fromEntries(
          classStack.classes.map((c) => [c, total > 0 ? ((p[c] ?? 0) / total) * 100 : 0]),
        ),
      };
    });
  }, [classStack, stackMode]);

  const currentValue = useMemo(
    () => assets.filter(isOpenPosition).reduce((s, a) => s + assetCurrentValue(a), 0),
    [assets],
  );
  // Data de referência dos valores de hoje: a cotação mais recente.
  const pricedAt = useMemo(
    () =>
      assets
        .filter(isOpenPosition)
        .reduce<string | null>(
          (max, a) =>
            a.price_updated_at && a.price_updated_at > (max ?? "") ? a.price_updated_at : max,
          null,
        ),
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

  const failed = assetsQ.isError || txQ.isError || divQ.isError;
  if (failed) {
    return (
      <div className="space-y-6">
        <PageHeader title="Desempenho" />
        <ErrorState
          onRetry={() => {
            for (const q of [assetsQ, txQ, divQ, snapQ]) if (q.isError) void q.refetch();
          }}
        />
      </div>
    );
  }
  if (loading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Desempenho" />
        <KpiGridSkeleton count={4} />
        <Skeleton className="h-80 w-full" />
      </div>
    );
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
        subtitle={
          pricedAt
            ? `Calculado a partir dos teus movimentos. Cotações de ${formatDatePt(pricedAt)}, ${formatTimePt(pricedAt)}.`
            : "Calculado a partir dos teus movimentos."
        }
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

      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <MetricCard
          label="Resultado do período"
          value={privateEUR(perf.absolute, hidden)}
          sub={`Retorno simples: ${pct(perf.simplePct)}`}
          tone={tone(perf.absolute)}
        />
        <MetricCard
          label="Não realizado"
          value={privateEUR(perf.unrealized, hidden)}
          sub="Posições abertas, desde a compra"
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

      {period !== "all" && (
        <p className="-mt-3 text-xs text-muted-foreground">
          O resultado do período é o que a carteira ganhou nele, sem contar aportes nem vendas. Não
          é a soma dos outros três: o «não realizado» conta desde a compra.
        </p>
      )}

      <Card
        title="Evolução por classe"
        note={
          stackMode === "value"
            ? "Valor de mercado de cada classe, empilhado, nas fotografias diárias do período."
            : "Peso de cada classe na carteira ao longo do período (soma 100 %)."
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
          loading={snapQ.isLoading}
          empty={classStack.points.length < 2}
          emptyLabel={
            snapQ.isError
              ? "Não foi possível carregar o histórico. Recarrega a página para tentar de novo."
              : "Ainda não há fotografias por classe suficientes neste período."
          }
        >
          <AreaChart data={stackPoints}>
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
              width={64}
              domain={stackMode === "weight" ? [0, 100] : [0, "auto"]}
              allowDataOverflow={stackMode === "weight"}
              tickFormatter={(v: number) =>
                stackMode === "weight" ? formatPct(v, 0) : hidden ? "•" : formatEURCompact(v)
              }
            />
            <Tooltip
              content={
                <ChartTooltip
                  labelFormatter={formatChartTooltipDate}
                  valueFormatter={(v) =>
                    stackMode === "weight" ? formatPct(v, 1) : privateEUR(v, hidden)
                  }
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
          title="Retorno da carteira (TWR)"
          note="Quanto rendeu o que tens, sem contar quando entrou dinheiro novo. É o valor a comparar com um índice."
        >
          {perf.twr.totalPct != null ? (
            <p>
              <span className="num text-2xl font-semibold">{pct(perf.twr.totalPct)}</span>{" "}
              <span className="text-xs text-muted-foreground">acumulado no período escolhido</span>
            </p>
          ) : snapQ.isLoading ? (
            <Skeleton className="h-8 w-28" />
          ) : (
            <p className="text-sm text-muted-foreground">
              Dados não disponíveis — {perf.twr.unavailable ?? "histórico insuficiente"}. São
              necessárias pelo menos duas valorizações reais da carteira.
            </p>
          )}
        </Card>
        <Card
          title="Retorno do teu dinheiro (XIRR)"
          note="Rendimento anual do dinheiro que investiste, contando a data de cada compra e venda."
        >
          {perf.mwr.annualizedPct != null ? (
            <p>
              <span className="num text-2xl font-semibold">{pct(perf.mwr.annualizedPct)}</span>{" "}
              <span className="text-xs text-muted-foreground">
                ao ano, desde o início (não depende do período)
              </span>
            </p>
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
          loading={sp500Q.isLoading || snapQ.isLoading}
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
        {snapQ.isLoading ? (
          <Skeleton className="h-72 w-full" />
        ) : snapQ.isError ? (
          <ErrorState onRetry={() => void snapQ.refetch()} />
        ) : snapSeries.length === 0 ? (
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
                  width={64}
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
          note="Valorização desde a compra, mais o resultado das vendas (FIFO) e os dividendos do período."
        >
          <ContributionList rows={contributions} hidden={hidden} />
        </Card>

        <Card
          title="Desempenho por classe"
          note="Resultado: valorização desde a compra, mais as vendas e os dividendos do período."
        >
          {classes.length === 0 ? (
            <p className="text-sm text-muted-foreground">Dados não disponíveis.</p>
          ) : (
            <ClassReturnsTable rows={classes} returns={classReturns} hidden={hidden} />
          )}
        </Card>
      </div>

      <Card
        title="Queda máxima"
        note="A maior descida do retorno face ao máximo anterior (drawdown), sem contar aportes nem vendas. Usa as fotografias diárias."
      >
        {dd.maxPct == null ? (
          <p className="text-sm text-muted-foreground">
            Dados não disponíveis — {dd.unavailable ?? "sem histórico de valorizações"}.
          </p>
        ) : (
          <p className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
            <span>
              Maior queda: <span className="num text-base font-semibold">{pct(dd.maxPct)}</span>
            </span>
            <span>
              Hoje face ao máximo:{" "}
              <span className="num text-base font-semibold">{pct(dd.currentPct)}</span>
            </span>
          </p>
        )}
      </Card>
    </div>
  );
}

/** Quantos ativos aparecem de cada lado antes de "Ver todos". */
const TOP_CONTRIBUTIONS = 6;
const BOTTOM_CONTRIBUTIONS = 3;

/** Contributo de cada ativo: os que mais somaram e, sempre à vista, os que mais tiraram. */
function ContributionList({ rows, hidden }: { rows: AssetContribution[]; hidden: boolean }) {
  const [all, setAll] = useState(false);
  if (rows.length === 0)
    return <p className="text-sm text-muted-foreground">Dados não disponíveis.</p>;

  const collapsible = rows.length > TOP_CONTRIBUTIONS + BOTTOM_CONTRIBUTIONS;
  const showAll = all || !collapsible;
  const top = showAll ? rows : rows.slice(0, TOP_CONTRIBUTIONS);
  // As linhas vêm ordenadas do maior para o menor contributo.
  const bottom = showAll
    ? []
    : rows
        .slice(TOP_CONTRIBUTIONS)
        .filter((r) => r.total < 0)
        .slice(-BOTTOM_CONTRIBUTIONS);

  const item = (c: AssetContribution) => (
    <li key={c.assetId ?? c.name} className="border-t border-border/60 py-2.5 first:border-t-0">
      <div className="flex items-start justify-between gap-3 text-sm">
        <span className="min-w-0 font-medium">{c.name}</span>
        <span className={cn("num shrink-0", c.total >= 0 ? "text-success" : "text-destructive")}>
          {privateSignedEUR(c.total, hidden)}
        </span>
      </div>
      {(c.realized !== 0 || c.dividends !== 0) && (
        <p className="num mt-0.5 text-xs text-muted-foreground">
          Valorização {privateSignedEUR(c.appreciation, hidden)}
          {c.realized !== 0 && <> · Vendas {privateSignedEUR(c.realized, hidden)}</>}
          {c.dividends !== 0 && <> · Dividendos {privateEUR(c.dividends, hidden)}</>}
        </p>
      )}
    </li>
  );

  return (
    <>
      <ul>{top.map(item)}</ul>
      {bottom.length > 0 && (
        <>
          <h3 className="mt-3 border-t border-border pt-3 text-xs font-medium text-muted-foreground">
            Os que mais tiraram
          </h3>
          <ul>{bottom.map(item)}</ul>
        </>
      )}
      {collapsible && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
        >
          {all ? "Ver menos" : `Ver os ${rows.length} ativos`}
        </Button>
      )}
    </>
  );
}

const RETURN_INFO = {
  simple: "Resultado total (valorização, vendas e dividendos) a dividir pelo capital investido.",
  twr: "Retorno da classe no período escolhido, sem o efeito das datas em que entrou dinheiro. É o que se compara com um índice.",
  xirr: "Rendimento anual do teu dinheiro nesta classe, desde o início, contando a data de cada compra.",
} as const;

/** Desempenho por classe: tabela em ecrãs largos, cartões no telemóvel. */
function ClassReturnsTable({
  rows,
  returns,
  hidden,
}: {
  rows: ClassPerformance[];
  returns: Map<AssetClass, ClassReturns>;
  hidden: boolean;
}) {
  const heads = [
    { label: "Retorno", info: RETURN_INFO.simple },
    { label: "TWR", info: RETURN_INFO.twr },
    { label: "XIRR/ano", info: RETURN_INFO.xirr },
  ];
  const ratesOf = (c: ClassPerformance) => {
    const r = returns.get(c.class);
    return [
      { value: shortPct(c.returnPct), missing: undefined },
      { value: shortPct(r?.twr.totalPct ?? null), missing: r?.twr.unavailable },
      { value: shortPct(r?.mwr.annualizedPct ?? null), missing: r?.mwr.unavailable },
    ];
  };
  const tone = (v: number) => (v >= 0 ? "text-success" : "text-destructive");

  return (
    <>
      <ul className="divide-y divide-border/60 xl:hidden">
        {rows.map((c) => (
          <li key={c.class} className="py-3 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{c.label}</p>
                <p className="num text-xs text-muted-foreground">
                  {privateEUR(c.value, hidden)} · investido {privateEUR(c.invested, hidden)}
                </p>
              </div>
              <span className={cn("num shrink-0 text-sm font-medium", tone(c.totalResult))}>
                {privateSignedEUR(c.totalResult, hidden)}
              </span>
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-2">
              {ratesOf(c).map((r, i) => (
                <div key={heads[i]!.label}>
                  <dt className="flex items-center gap-1 text-xs text-muted-foreground">
                    {heads[i]!.label}
                    <InfoTip label={`O que é ${heads[i]!.label}?`}>
                      {heads[i]!.info}
                      {r.missing && <p className="mt-1">Sem valor: {r.missing}.</p>}
                    </InfoTip>
                  </dt>
                  <dd className="num text-sm">{r.value}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto xl:block">
        <table className="w-full text-sm">
          <caption className="sr-only">Resultado e rentabilidade por classe de ativo</caption>
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th scope="col" className="py-2 font-medium">
                Classe
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Investido
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Valor
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Resultado
              </th>
              {heads.map((h) => (
                <th key={h.label} scope="col" className="py-2 text-right font-medium">
                  <span className="inline-flex items-center gap-1">
                    {h.label}
                    <InfoTip label={`O que é ${h.label}?`}>{h.info}</InfoTip>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.class} className="border-t border-border/60">
                <th scope="row" className="py-2 text-left font-normal">
                  {c.label}
                </th>
                <td className="num whitespace-nowrap py-2 pl-2 text-right text-muted-foreground">
                  {privateEUR(c.invested, hidden)}
                </td>
                <td className="num whitespace-nowrap py-2 pl-2 text-right">
                  {privateEUR(c.value, hidden)}
                </td>
                <td
                  className={cn("num whitespace-nowrap py-2 pl-2 text-right", tone(c.totalResult))}
                >
                  {privateSignedEUR(c.totalResult, hidden)}
                </td>
                {ratesOf(c).map((r, i) => (
                  <td
                    key={heads[i]!.label}
                    className="num whitespace-nowrap py-2 pl-2 text-right"
                    title={r.missing ?? undefined}
                  >
                    {r.value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
