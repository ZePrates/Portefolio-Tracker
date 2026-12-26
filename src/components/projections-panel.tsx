import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Info, Target } from "lucide-react";
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import { listAssets } from "@/lib/portfolio.functions";
import { getFireProgress } from "@/lib/goals.functions";
import { assetCurrentValue, type Asset } from "@/lib/portfolio-types";
import {
  DEFAULT_SCENARIOS,
  PROJECTION_HORIZONS,
  goalProjection,
  projectPortfolio,
  type GoalProjection,
} from "@/lib/projections";
import {
  formatDurationPt,
  formatEURCompact,
  formatMonthLongPt,
  formatNumber,
  formatPct,
  parseNumberOr,
  parseNumberPt,
} from "@/lib/format";
import { usePrivateMode } from "@/components/private-mode";
import {
  Button,
  Card,
  ErrorState,
  Field,
  KpiGridSkeleton,
  MetricCard,
  SelectInput,
  TextInput,
} from "@/components/ui-bits";
import {
  AXIS_LINE,
  AXIS_TICK,
  ChartFrame,
  ChartLegend,
  ChartTooltip,
  GRID_PROPS,
  VALUE_COLOR,
} from "@/components/chart-kit";
import { cn } from "@/lib/utils";
import { privateEUR } from "@/components/private-value";

/** Diferença, em pontos percentuais, entre o cenário base e os outros dois. */
const SPREAD = 3;
/** Os cenários com a grafia do resto da app ("Otimista"). */
const SCENARIOS = DEFAULT_SCENARIOS.map((s) =>
  s.key === "optimistic" ? { ...s, label: "Otimista" } : s,
);
/** Cor de cada cenário no gráfico e na legenda. */
const SCENARIO_COLOR = {
  conservative: "var(--color-chart-3)",
  base: VALUE_COLOR,
  optimistic: "var(--color-chart-2)",
} as const;

interface ProjectionForm {
  monthly: string;
  horizon: number;
  target: string;
  returns: Record<string, string>;
}

interface FireData {
  settings: { monthlyContribution: number } | null;
  basis: { settings: { monthlyContribution: number } } | null;
  progress: { fireNumber: number; realReturnPct: number } | null;
}

const pt = (n: number, decimals = 0) => formatNumber(n, decimals).replace(/\s/g, "");

/** Valores iniciais: os do objetivo FIRE, quando existe; senão os de referência. */
function initialForm(fire: FireData | undefined): ProjectionForm {
  // O número FIRE está em euros de hoje, por isso o retorno tem de ser o real.
  const base =
    fire?.progress?.realReturnPct ??
    DEFAULT_SCENARIOS.find((s) => s.key === "base")!.annualReturnPct;
  const returnOf = (key: string) =>
    key === "conservative"
      ? Math.max(0, base - SPREAD)
      : key === "optimistic"
        ? base + SPREAD
        : base;
  return {
    monthly: pt(fire?.basis?.settings.monthlyContribution ?? 500),
    horizon: 10,
    target: pt(Math.round(fire?.progress?.fireNumber ?? 50_000)),
    returns: Object.fromEntries(DEFAULT_SCENARIOS.map((s) => [s.key, pt(returnOf(s.key), 2)])),
  };
}

/** "Em setembro de 2047, daqui a 20 anos e 10 meses". */
function goalText(goal: GoalProjection): string {
  if (!goal.reached || goal.month == null) return "Não atingido em 30 anos";
  if (goal.month === 0) return "Já atingido";
  return `Em ${formatMonthLongPt(goal.date)}, daqui a ${formatDurationPt(goal.month)}`;
}

/** Marcas do eixo só em anos inteiros (o ponto é mensal): no máximo seis. */
function yearTicks(years: number): number[] {
  if (years <= 1) return [0, 3, 6, 9, 12];
  const step = Math.ceil(years / 5);
  return Array.from({ length: Math.floor(years / step) + 1 }, (_, i) => i * step * 12);
}

/** Projeções da carteira (separador de Objetivos), ligadas ao objetivo FIRE. */
export function ProjectionsPanel() {
  const { hidden } = usePrivateMode();
  const fetchAssets = useServerFn(listAssets);
  const fetchFire = useServerFn(getFireProgress);
  const assetsQ = useQuery({ queryKey: ["assets"], queryFn: () => fetchAssets() });
  const fireQ = useQuery({ queryKey: ["fire"], queryFn: () => fetchFire() });
  const fire = fireQ.data as FireData | undefined;

  const currentValue = useMemo(
    () => ((assetsQ.data ?? []) as Asset[]).reduce((sum, a) => sum + assetCurrentValue(a), 0),
    [assetsQ.data],
  );

  const [form, setForm] = useState<ProjectionForm | null>(null);
  useEffect(() => {
    if (form === null && !fireQ.isLoading) setForm(initialForm(fire));
  }, [form, fireQ.isLoading, fire]);

  if (assetsQ.isError) return <ErrorState onRetry={() => void assetsQ.refetch()} />;
  if (assetsQ.isLoading || form === null) return <KpiGridSkeleton count={2} />;

  const monthlyContribution = Math.max(0, parseNumberOr(form.monthly, 0));
  const target = Math.max(0, parseNumberOr(form.target, 0));
  const fromFire = !!fire?.settings;
  // Campo por preencher ou ilegível: as contas usam 0, por isso avisa-se.
  const amountError = (text: string) =>
    parseNumberPt(text) >= 0 ? undefined : "Indica um valor em euros. As contas estão a usar 0.";
  const rateError = (text: string) =>
    Number.isFinite(parseNumberPt(text))
      ? undefined
      : "Indica uma percentagem. As contas estão a usar 0.";

  const simulations = SCENARIOS.map((scenario) => {
    const annualReturnPct = parseNumberOr(form.returns[scenario.key] ?? "", 0);
    return {
      ...scenario,
      annualReturnPct,
      projection: projectPortfolio({
        currentValue,
        monthlyContribution,
        annualReturnPct,
        years: form.horizon,
      }),
      goal: goalProjection(
        { currentValue, monthlyContribution, annualReturnPct, maxYears: 30 },
        target,
      ),
    };
  });

  const chartData =
    simulations[0]?.projection.points.map((point, index) => ({
      month: point.month,
      conservador: simulations[0]?.projection.points[index]?.value ?? 0,
      base: simulations[1]?.projection.points[index]?.value ?? 0,
      otimista: simulations[2]?.projection.points[index]?.value ?? 0,
    })) ?? [];
  const selectedBase = simulations[1];

  // Modo privado: os montantes ficam mascarados (o campo continua editável).
  const moneyMask = hidden ? "[-webkit-text-security:disc]" : undefined;

  const set = (key: "monthly" | "target") => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => (f ? { ...f, [key]: e.target.value } : f));

  return (
    <>
      <Card>
        <div className="mb-4 flex items-start gap-3">
          <Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <p className="text-xs leading-5 text-muted-foreground">
            Estas projeções são{" "}
            <strong className="text-foreground">simulações, não previsões garantidas</strong>. O
            valor atual é real; os valores futuros dependem dos pressupostos abaixo e não alteram a
            carteira.{" "}
            {fromFire
              ? "Os valores iniciais vêm do teu objetivo FIRE (aporte, retorno real já descontado da inflação e número FIRE), por isso os valores futuros estão em euros de hoje."
              : "Define o objetivo FIRE no separador FIRE para partires dos teus valores."}
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Aporte mensal (€)" error={amountError(form.monthly)}>
            <TextInput
              inputMode="decimal"
              autoComplete="off"
              value={form.monthly}
              onChange={set("monthly")}
              className={moneyMask}
            />
          </Field>
          <Field label="Horizonte">
            <SelectInput
              value={form.horizon}
              onChange={(e) => setForm((f) => (f ? { ...f, horizon: Number(e.target.value) } : f))}
            >
              {PROJECTION_HORIZONS.map((years) => (
                <option key={years} value={years}>
                  {years} {years === 1 ? "ano" : "anos"}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field
            label={fromFire ? "Objetivo (€) — número FIRE" : "Objetivo (€)"}
            error={amountError(form.target)}
          >
            <TextInput
              inputMode="decimal"
              autoComplete="off"
              value={form.target}
              onChange={set("target")}
              className={moneyMask}
            />
          </Field>
        </div>
        {fromFire && (
          <div className="mt-3">
            <Button variant="ghost" size="sm" onClick={() => setForm(initialForm(fire))}>
              Repor os valores do FIRE
            </Button>
          </div>
        )}
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        <MetricCard label="Valor atual (real)" value={privateEUR(currentValue, hidden)} />
        <MetricCard
          label={`Valor base em ${form.horizon} ${form.horizon === 1 ? "ano" : "anos"}`}
          value={privateEUR(selectedBase?.projection.final.value ?? 0, hidden)}
          sub={
            <>
              se investires {privateEUR(monthlyContribution, hidden)} por mês a{" "}
              {formatPct(selectedBase?.annualReturnPct ?? 0, 1)} ao ano
            </>
          }
        />
      </div>

      <Card
        title="Crescimento projetado"
        description="Capitalização mensal; o aporte é considerado no fim de cada mês."
      >
        <ChartLegend
          className="mb-3"
          items={simulations.map((x) => ({
            label: x.label,
            color: SCENARIO_COLOR[x.key as keyof typeof SCENARIO_COLOR],
            value: <span className="num text-foreground">{formatPct(x.annualReturnPct, 1)}</span>,
          }))}
        />
        <ChartFrame
          label="Crescimento projetado da carteira nos cenários conservador, base e otimista"
          height={320}
        >
          <LineChart data={chartData} margin={{ top: 8, right: 8, left: 8, bottom: 8 }}>
            <CartesianGrid {...GRID_PROPS} />
            <XAxis
              dataKey="month"
              tick={AXIS_TICK}
              axisLine={AXIS_LINE}
              tickLine={false}
              type="number"
              domain={[0, form.horizon * 12]}
              ticks={yearTicks(form.horizon)}
              tickFormatter={(m: number) =>
                m === 0 ? "hoje" : m % 12 === 0 ? `${m / 12} a` : `${m} m`
              }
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
                  labelFormatter={(m) =>
                    Number(m) === 0 ? "Hoje" : `Daqui a ${formatDurationPt(Number(m))}`
                  }
                  valueFormatter={(v) => privateEUR(v, hidden)}
                />
              }
            />
            <Line
              type="monotone"
              dataKey="conservador"
              isAnimationActive={false}
              stroke={SCENARIO_COLOR.conservative}
              strokeWidth={2}
              dot={false}
              name="Conservador"
            />
            <Line
              type="monotone"
              dataKey="base"
              isAnimationActive={false}
              stroke={SCENARIO_COLOR.base}
              strokeWidth={3}
              dot={false}
              name="Base"
            />
            <Line
              type="monotone"
              dataKey="otimista"
              isAnimationActive={false}
              stroke={SCENARIO_COLOR.optimistic}
              strokeWidth={2}
              dot={false}
              name="Otimista"
            />
          </LineChart>
        </ChartFrame>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        {simulations.map((scenario) => (
          <Card
            key={scenario.key}
            title={scenario.label}
            action={
              <span className="text-muted-foreground">
                {formatPct(scenario.annualReturnPct, 1)} / ano
              </span>
            }
          >
            <dl className="grid grid-cols-2 gap-3">
              <div>
                <dt className="text-xs text-muted-foreground">Valor final</dt>
                <dd className="num mt-1 font-semibold">
                  {privateEUR(scenario.projection.final.value, hidden)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Capital aportado</dt>
                <dd className="num mt-1 font-semibold">
                  {privateEUR(scenario.projection.final.invested, hidden)}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-muted-foreground">Ganhos projetados</dt>
                <dd
                  className={cn(
                    "num mt-1 font-semibold",
                    scenario.projection.final.gains >= 0 ? "text-success" : "text-destructive",
                  )}
                >
                  {privateEUR(scenario.projection.final.gains, hidden)}
                </dd>
              </div>
            </dl>
          </Card>
        ))}
      </div>

      <Card
        title="Objetivo"
        icon={<Target aria-hidden className="h-4 w-4 text-primary" />}
        description={
          <>
            Primeiro momento em que a simulação atinge {privateEUR(target, hidden)}. O cálculo
            considera até 30 anos.
          </>
        }
      >
        <div className="grid gap-3 md:grid-cols-3">
          {simulations.map((scenario) => (
            <div key={scenario.key} className="rounded-lg border border-border/60 p-4">
              <p className="text-sm font-medium">{scenario.label}</p>
              <p className="mt-2 text-sm">{goalText(scenario.goal)}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card
        title="Pressupostos dos cenários"
        description="Os valores editados servem só para esta simulação e não alteram a carteira nem o objetivo FIRE."
      >
        <div className="grid gap-4 md:grid-cols-3">
          {SCENARIOS.map((scenario) => (
            <Field
              key={scenario.key}
              label={`${scenario.label} — retorno anual${fromFire ? " real" : ""} (%)`}
              error={rateError(form.returns[scenario.key] ?? "")}
            >
              <TextInput
                inputMode="decimal"
                autoComplete="off"
                value={form.returns[scenario.key] ?? ""}
                onChange={(e) =>
                  setForm((f) =>
                    f ? { ...f, returns: { ...f.returns, [scenario.key]: e.target.value } } : f,
                  )
                }
              />
            </Field>
          ))}
        </div>
      </Card>
    </>
  );
}
