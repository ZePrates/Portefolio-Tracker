import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PageTabs } from "@/components/page-tabs";
import { ProjectionsPanel } from "@/components/projections-panel";
import { PurchaseSimulator } from "@/components/purchase-simulator";
import { RiskProfilePanel } from "@/components/risk-profile-panel";
import { tabSearch } from "@/lib/tab-search";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { Flame, Scale, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Field,
  MetricCard,
  PageHeader,
  TextInput,
} from "@/components/ui-bits";
import { Skeleton } from "@/components/ui/skeleton";
import { CLASS_COLOR } from "@/components/chart-kit";
import { FireCountdown, FireLevels } from "@/components/fire-levels";
import { usePrivateMode } from "@/components/private-mode";
import {
  getAllocation,
  getFireProgress,
  saveFireSettings,
  setAllocationTargets,
} from "@/lib/goals.functions";
import { formatNumber, formatPct, formatPp, parseNumberPt } from "@/lib/format";
import { FIRE_DEFAULTS, validateFire, type FireForm } from "@/lib/fire-form";
import type { AssetClass } from "@/lib/portfolio-types";
import { privateEUR } from "@/components/private-value";

const TABS = ["fire", "alocacao", "projecoes", "simulador", "perfil"] as const;
type Tab = (typeof TABS)[number];

const DESCRIPTION =
  "Independência financeira (FIRE), alocação-alvo, projeções, simulação de compras e perfil de risco.";

export const Route = createFileRoute("/_authenticated/objetivos")({
  head: () => ({
    meta: [
      { title: "Objetivos — Portefólio Tracker" },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: "Objetivos — Portefólio Tracker" },
      { property: "og:description", content: DESCRIPTION },
    ],
  }),
  validateSearch: tabSearch(TABS),
  component: ObjetivosPage,
});

function ObjetivosPage() {
  const { tab = "fire" } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const setTab = (t: Tab) =>
    void navigate({ search: t === "fire" ? {} : { tab: t }, replace: true });
  return (
    <div className="space-y-6">
      <PageHeader title="Objetivos" subtitle={DESCRIPTION} />
      <PageTabs
        label="Secções de objetivos"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "fire", label: "FIRE", content: <FireSection /> },
          { id: "alocacao", label: "Alocação", content: <AllocationSection /> },
          { id: "projecoes", label: "Projeções", content: <ProjectionsPanel /> },
          { id: "simulador", label: "Simular compra", content: <PurchaseSimulator /> },
          { id: "perfil", label: "Perfil de risco", content: <RiskProfilePanel /> },
        ]}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* FIRE                                                                */
/* ------------------------------------------------------------------ */

function FireSection() {
  const { hidden } = usePrivateMode();
  const queryClient = useQueryClient();
  const fetchFire = useServerFn(getFireProgress);
  const saveFn = useServerFn(saveFireSettings);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["fire"],
    queryFn: () => fetchFire(),
  });

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<FireForm>(FIRE_DEFAULTS);
  const [touched, setTouched] = useState<Partial<Record<keyof FireForm, boolean>>>({});
  const [saving, setSaving] = useState(false);

  // Ao abrir a edição, parte dos valores guardados (ou dos valores por defeito).
  const startEditing = () => {
    const s = data?.settings;
    setForm(
      s
        ? {
            annualExpenses: formatNumber(s.annualExpenses, 0).replace(/\s/g, ""),
            safeWithdrawalRate: String(s.safeWithdrawalRate).replace(".", ","),
            monthlyContribution: String(s.monthlyContribution).replace(".", ","),
            expectedReturnPct: String(s.expectedReturnPct).replace(".", ","),
            inflationPct: String(s.inflationPct).replace(".", ","),
          }
        : FIRE_DEFAULTS,
    );
    setTouched({});
    setEditing(true);
  };

  const errors = useMemo(() => validateFire(form), [form]);
  const showError = (k: keyof FireForm) => (touched[k] ? errors[k] : undefined);

  const set = (k: keyof FireForm) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setTouched((t) => ({ ...t, [k]: true }));
  };

  const save = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setTouched({
      annualExpenses: true,
      safeWithdrawalRate: true,
      monthlyContribution: true,
      expectedReturnPct: true,
      inflationPct: true,
    });
    if (Object.keys(errors).length > 0) return;
    setSaving(true);
    try {
      await saveFn({
        data: {
          annualExpenses: parseNumberPt(form.annualExpenses),
          safeWithdrawalRate: parseNumberPt(form.safeWithdrawalRate),
          monthlyContribution: parseNumberPt(form.monthlyContribution),
          expectedReturnPct: parseNumberPt(form.expectedReturnPct),
          inflationPct: parseNumberPt(form.inflationPct),
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["fire"] });
      toast.success("Objetivo FIRE guardado.");
      setEditing(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível guardar o objetivo.");
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) {
    return (
      <Card title="Progresso FIRE" icon={<Flame aria-hidden className="h-4 w-4 text-primary" />}>
        <div aria-busy="true" aria-label="A carregar" className="space-y-3">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      </Card>
    );
  }
  if (isError) return <ErrorState onRetry={() => void refetch()} />;

  const progress = data?.progress;
  const showForm = editing || !data?.settings;

  return (
    <Card
      title="Progresso FIRE"
      icon={<Flame aria-hidden className="h-4 w-4 text-primary" />}
      description="O número FIRE é o capital que sustenta as tuas despesas com a taxa de levantamento escolhida (regra dos 25× com 4 %)."
      action={
        !showForm ? (
          <Button variant="ghost" size="sm" onClick={startEditing}>
            Editar
          </Button>
        ) : undefined
      }
    >
      {showForm ? (
        <form onSubmit={save} noValidate className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field
              label="Despesas anuais (€)"
              required
              error={showError("annualExpenses")}
              hint="O que gastas por ano, em euros de hoje."
            >
              <TextInput
                inputMode="decimal"
                autoComplete="off"
                value={form.annualExpenses}
                onChange={set("annualExpenses")}
                placeholder="ex.: 24 000"
              />
            </Field>
            <Field
              label="Taxa de levantamento segura (%)"
              required
              error={showError("safeWithdrawalRate")}
            >
              <TextInput
                inputMode="decimal"
                autoComplete="off"
                value={form.safeWithdrawalRate}
                onChange={set("safeWithdrawalRate")}
              />
            </Field>
            <Field
              label="Aporte mensal previsto (€)"
              error={showError("monthlyContribution")}
              hint="Só conta enquanto não houver 6 meses de compras; depois usa-se a tua média real."
            >
              <TextInput
                inputMode="decimal"
                autoComplete="off"
                value={form.monthlyContribution}
                onChange={set("monthlyContribution")}
              />
            </Field>
            <Field
              label="Retorno anual esperado (%)"
              error={showError("expectedReturnPct")}
              hint="Nominal, antes da inflação. As ações globais deram cerca de 7 a 8 % a longo prazo."
            >
              <TextInput
                inputMode="decimal"
                autoComplete="off"
                value={form.expectedReturnPct}
                onChange={set("expectedReturnPct")}
              />
            </Field>
            <Field label="Inflação anual esperada (%)" error={showError("inflationPct")}>
              <TextInput
                inputMode="decimal"
                autoComplete="off"
                value={form.inflationPct}
                onChange={set("inflationPct")}
              />
            </Field>
          </div>
          <div className="flex gap-2">
            <Button type="submit" loading={saving}>
              Guardar objetivo
            </Button>
            {data?.settings && (
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                Cancelar
              </Button>
            )}
          </div>
        </form>
      ) : (
        progress && (
          <div className="space-y-5">
            <div>
              <div className="flex items-baseline justify-between gap-3">
                <p className="num text-2xl font-bold">{formatPct(progress.progressPct, 1)}</p>
                <p className="text-xs text-muted-foreground">do número FIRE</p>
              </div>
              <div
                role="progressbar"
                aria-label="Progresso FIRE"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, Math.round(progress.progressPct))}
                className="mt-2 h-2.5 overflow-hidden rounded-full bg-secondary"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width]"
                  style={{ width: `${Math.min(100, progress.progressPct)}%` }}
                />
              </div>
            </div>
            {data?.details && (
              <FireCountdown
                details={data.details}
                realReturnPct={progress.realReturnPct}
                hidden={hidden}
              />
            )}
            <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-3">
              <MetricCard
                className="col-span-2 sm:col-span-1"
                label="Número FIRE"
                value={privateEUR(progress.fireNumber, hidden)}
              />
              <MetricCard
                className="col-span-2 sm:col-span-1"
                label="Falta"
                value={privateEUR(progress.remaining, hidden)}
              />
              <MetricCard
                className="col-span-2 lg:col-span-1"
                label="Despesas cobertas"
                value={formatPct(progress.passiveCoveragePct, 1)}
                sub="dividendos e juros P2P líquidos (12 m) ÷ despesas"
              />
            </div>
            {data?.basis && data.settings && (
              <div
                role="note"
                className="space-y-1 rounded-lg border border-border bg-secondary/40 p-3 text-sm text-muted-foreground"
              >
                <p>
                  {data.basis.contributionSource === "real" ? (
                    <>
                      Aporte usado:{" "}
                      <span className="num font-medium text-foreground">
                        {privateEUR(data.basis.settings.monthlyContribution, hidden)}
                      </span>{" "}
                      por mês, a média do que investiste nos últimos {data.basis.contributionMonths}{" "}
                      meses completos (compras menos vendas e dividendos, mais P2P). Tinhas previsto{" "}
                      {privateEUR(data.settings.monthlyContribution, hidden)}.
                    </>
                  ) : (
                    <>
                      Aporte usado: o que previste,{" "}
                      {privateEUR(data.settings.monthlyContribution, hidden)} por mês. Com 6 meses
                      de compras passa a ser a tua média real.
                    </>
                  )}
                </p>
                {data.basis.returnAdjusted && (
                  <p className="flex items-start gap-2">
                    <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                    <span>
                      O retorno que escolheste ({formatPct(data.settings.expectedReturnPct, 1)} ao
                      ano) está acima do que as ações globais deram a longo prazo. As contas usam{" "}
                      {formatPct(progress.realReturnPct, 1)} real; o teu valor fica na tabela de
                      cenários, para comparar.
                    </span>
                  </p>
                )}
              </div>
            )}
            {data?.details && <FireLevels details={data.details} hidden={hidden} />}
          </div>
        )
      )}
    </Card>
  );
}

/** "70" ou "12,5": até uma casa decimal, sem zeros a mais. */
const percentText = (n: number) => String(Math.round(n * 10) / 10).replace(".", ",");

/* ------------------------------------------------------------------ */
/* Alocação-alvo                                                       */
/* ------------------------------------------------------------------ */

function AllocationSection() {
  const { hidden } = usePrivateMode();
  const queryClient = useQueryClient();
  const fetchAllocation = useServerFn(getAllocation);
  const saveFn = useServerFn(setAllocationTargets);

  const [contributionText, setContributionText] = useState("");
  const contribution = Math.max(0, parseNumberPt(contributionText) || 0);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["allocation", "class", contribution],
    queryFn: () => fetchAllocation({ data: { scope: "class", contribution } }),
    // Cada dígito do aporte é um pedido novo: sem os dados anteriores, o cartão
    // voltava ao esqueleto e o campo perdia o foco a meio da escrita.
    placeholderData: keepPreviousData,
  });

  const [targets, setTargets] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Sincroniza o editor com o que está guardado (só se o utilizador não estiver a editar).
  // Os pesos do cálculo vêm repartidos para somarem 100; no editor mostra-se o que foi escrito.
  useEffect(() => {
    if (!data || dirty) return;
    const { rows, targetSum } = data.drift;
    setTargets(
      Object.fromEntries(
        rows
          .filter((r) => r.targetPct > 0)
          .map((r) => [r.key, percentText((r.targetPct * targetSum) / 100)]),
      ),
    );
  }, [data, dirty]);

  const invalid = Object.entries(targets)
    .filter(([, v]) => v.trim() !== "" && !(parseNumberPt(v) >= 0))
    .map(([key]) => key);
  const sum = Object.values(targets).reduce((s, v) => s + (parseNumberPt(v) || 0), 0);
  const overLimit = sum > 100.0001;
  const contributionInvalid =
    contributionText.trim() !== "" && !(parseNumberPt(contributionText) >= 0);

  const save = async () => {
    const list = Object.entries(targets)
      .map(([key, v]) => ({ key, targetPct: parseNumberPt(v) }))
      .filter((t) => Number.isFinite(t.targetPct) && t.targetPct > 0);
    setSaving(true);
    try {
      await saveFn({ data: { scope: "class", targets: list } });
      await queryClient.invalidateQueries({ queryKey: ["allocation"] });
      setDirty(false);
      toast.success(list.length > 0 ? "Alocação-alvo guardada." : "Alvos removidos.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível guardar os alvos.");
    } finally {
      setSaving(false);
    }
  };

  const discard = () => setDirty(false);

  const icon = <Scale aria-hidden className="h-4 w-4 text-primary" />;
  if (isLoading) {
    return (
      <Card title="Alocação-alvo" icon={icon}>
        <div aria-busy="true" aria-label="A carregar" className="space-y-2">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      </Card>
    );
  }
  if (isError || !data) return <ErrorState onRetry={() => void refetch()} />;

  const hasTargets = data.drift.targetSum > 0;
  const adjusted = hasTargets && Math.abs(data.drift.targetSum - 100) > 0.05;

  return (
    <Card
      title="Alocação-alvo"
      icon={icon}
      description="Opcional: define o peso que queres em cada classe. Não é obrigatório e não há valores por defeito."
    >
      <ul className="divide-y divide-border/60" aria-label="Peso atual, alvo e desvio por classe">
        {data.drift.rows.map((r) => {
          const raw = targets[r.key] ?? "";
          const has = (parseNumberPt(raw) || 0) > 0;
          const bad = invalid.includes(r.key);
          return (
            <li
              key={r.key}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
            >
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <span
                    aria-hidden
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{
                      background: CLASS_COLOR[r.key as AssetClass] ?? "var(--color-chart-8)",
                    }}
                  />
                  {r.label}
                </p>
                <p className="num mt-0.5 pl-[1.125rem] text-xs text-muted-foreground">
                  hoje {formatPct(r.currentPct, 1)}
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs text-muted-foreground sm:order-last">
                Alvo
                <TextInput
                  aria-label={`Alvo para ${r.label} (%)`}
                  aria-invalid={bad || undefined}
                  inputMode="decimal"
                  autoComplete="off"
                  className="w-20 text-right"
                  value={raw}
                  onChange={(e) => {
                    setDirty(true);
                    setTargets((t) => ({ ...t, [r.key]: e.target.value }));
                  }}
                />
                %
              </label>
              {/* O desvio é o do que está guardado: enquanto se edita, não se mostra. */}
              {has && hasTargets && !dirty && (
                <p className="num col-span-2 flex flex-wrap items-center gap-x-2 gap-y-1 pl-[1.125rem] text-xs text-muted-foreground sm:col-span-1 sm:pl-0">
                  {Math.abs(r.driftPct) >= 5 ? (
                    <Badge tone="warn">
                      {r.driftValue > 0 ? "Acima: " : "Abaixo: "}
                      {privateEUR(Math.abs(r.driftValue), hidden)}
                    </Badge>
                  ) : (
                    <Badge>No alvo</Badge>
                  )}
                  {formatPp(r.driftPct, 1)}
                  {adjusted && <> face a {formatPct(r.targetPct, 1)}</>}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Badge tone={overLimit ? "loss" : sum === 100 ? "gain" : "neutral"}>
          Soma dos alvos: {formatPct(sum, 1)}
        </Badge>
        {overLimit && (
          <p role="alert" className="text-xs text-destructive">
            A soma dos alvos não pode passar de 100 %.
          </p>
        )}
        {invalid.length > 0 && (
          <p role="alert" className="text-xs text-destructive">
            Há um alvo que não é um número. Corrige-o ou apaga-o antes de guardar.
          </p>
        )}
        {!dirty && adjusted && (
          <p className="text-xs text-muted-foreground">
            Como não somam 100 %, o desvio compara com os alvos ajustados na mesma proporção.
          </p>
        )}
        <div className="ml-auto flex gap-2">
          {dirty && (
            <Button variant="ghost" onClick={discard} disabled={saving}>
              Descartar
            </Button>
          )}
          <Button
            onClick={save}
            loading={saving}
            disabled={!dirty || overLimit || invalid.length > 0}
          >
            Guardar alvos
          </Button>
        </div>
      </div>

      <div className="mt-6 border-t border-border pt-4">
        <h3 className="text-sm font-semibold">Onde investir o próximo aporte</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Reparte o valor pelas classes abaixo do alvo, sem vender nada (evita realizar
          mais-valias).
        </p>
        <div className="mt-3 max-w-xs">
          <Field
            label="Aporte (€)"
            error={contributionInvalid ? "Indica um valor em euros (ex.: 500)." : undefined}
          >
            <TextInput
              inputMode="decimal"
              autoComplete="off"
              value={contributionText}
              onChange={(e) => setContributionText(e.target.value)}
              placeholder="ex.: 500"
            />
          </Field>
        </div>
        {contribution > 0 && !hasTargets && (
          <p className="mt-3 text-sm text-muted-foreground">
            Define e guarda os alvos acima para veres a sugestão.
          </p>
        )}
        {contribution > 0 && hasTargets && (
          <ul className="mt-3 space-y-1.5" aria-live="polite">
            {data.contribution.length === 0 ? (
              <li className="text-sm text-muted-foreground">Sem sugestão para este aporte.</li>
            ) : (
              data.contribution.map((s) => (
                <li key={s.key} className="flex items-center justify-between gap-3 text-sm">
                  <span>{s.label}</span>
                  <span className="num font-medium">{privateEUR(s.amount, hidden)}</span>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
    </Card>
  );
}
