import { formatChartMonth } from "@/lib/chart-dates";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { PageTabs } from "@/components/page-tabs";
import { DividendCalendarPanel } from "@/components/dividend-calendar-panel";
import { tabSearch } from "@/lib/tab-search";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidatePortfolio } from "@/lib/portfolio-queries";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useServerFn } from "@tanstack/react-start";
import { Ellipsis, Plus, Trash2, RefreshCw, ShieldCheck } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";
import { toast } from "sonner";
import {
  listAssets,
  listDividends,
  createDividend,
  deleteDividend,
} from "@/lib/portfolio.functions";
import { syncAllDividends, recalculateDividends, auditDividends } from "@/lib/dividends.functions";
import type { Asset, Dividend } from "@/lib/portfolio-types";
import { portfolioSummary } from "@/lib/dashboard";
import {
  grossOf,
  netOf,
  paymentState,
  totalUnconfirmed,
  type PaymentState,
  totalReceived,
  receivedInYear,
  receivedByMonth,
  receivedByAsset,
  receivedByCurrency,
} from "@/lib/dividends";
import {
  formatEURCompact,
  formatDatePt,
  formatPct,
  parseNumberOr,
  parseNumberPt,
} from "@/lib/format";
import { todayLisbon } from "@/lib/dates";
import { InfoTip } from "@/components/info-tip";
import { usePrivateMode } from "@/components/private-mode";
import {
  PageHeader,
  MetricCard,
  EmptyState,
  ErrorState,
  Badge,
  Button,
  Card,
  IconButton,
  Modal,
  Field,
  Segmented,
  SelectInput,
  TextInput,
  useConfirm,
} from "@/components/ui-bits";
import { DataTable, type Column } from "@/components/data-table";
import {
  AXIS_LINE,
  AXIS_TICK,
  ChartFrame,
  ChartTooltip,
  GRID_PROPS,
  VALUE_COLOR,
  chartPaint,
} from "@/components/chart-kit";
import { Skeleton } from "@/components/ui/skeleton";
import { privateQuantity } from "@/components/private-quantity";
import { privateEUR, privateMoney } from "@/components/private-value";

const TABS = ["recebidos", "calendario"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/_authenticated/dividendos")({
  head: () => ({
    meta: [
      { title: "Dividendos — Portefólio Tracker" },
      {
        name: "description",
        content:
          "Dividendos recebidos, anunciados e projetados: histórico mensal, calendário dos próximos pagamentos e yield sobre o custo.",
      },
      { property: "og:title", content: "Dividendos — Portefólio Tracker" },
      {
        property: "og:description",
        content: "Rendimentos passivos: recebidos, previstos e histórico.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: tabSearch(TABS),
  component: DividendosPage,
});

const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

function DividendosPage() {
  const { tab = "recebidos" } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const setTab = (t: Tab) =>
    void navigate({ search: t === "recebidos" ? {} : { tab: t }, replace: true });
  const { hidden } = usePrivateMode();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const fetchAssets = useServerFn(listAssets);
  const fetchDividends = useServerFn(listDividends);
  const createFn = useServerFn(createDividend);
  const deleteFn = useServerFn(deleteDividend);
  const syncFn = useServerFn(syncAllDividends);
  const recalcFn = useServerFn(recalculateDividends);
  const auditFn = useServerFn(auditDividends);

  const [open, setOpen] = useState(false);
  const [assetId, setAssetId] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(() => todayLisbon());
  const [exDate, setExDate] = useState("");
  const [tax, setTax] = useState("");
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [allUpcoming, setAllUpcoming] = useState(false);
  const [auditing, setAuditing] = useState(false);
  const [filter, setFilter] = useState<"all" | PaymentState>("all");
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  const { data: assetsRaw, isLoading: assetsLoading } = useQuery({
    queryKey: ["assets"],
    queryFn: () => fetchAssets(),
  });
  const {
    data: dividendsRaw,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["dividends"],
    queryFn: () => fetchDividends(),
  });

  const assets = useMemo(() => (assetsRaw ?? []) as Asset[], [assetsRaw]);
  const dividends = useMemo(() => (dividendsRaw ?? []) as Dividend[], [dividendsRaw]);

  const today = todayLisbon();
  const thisYear = Number(today.slice(0, 4));
  const byState = useMemo(() => {
    const out: Record<PaymentState, Dividend[]> = { received: [], scheduled: [], unconfirmed: [] };
    for (const d of dividends) out[paymentState(d, today)].push(d);
    return out;
  }, [dividends, today]);
  // Anos com pagamentos recebidos: em janeiro, o ano que acabou continua à mão.
  const years = useMemo(() => {
    const paid = byState.received.map((d) => Number((d.payment_date ?? d.paid_at).slice(0, 4)));
    return [...new Set([thisYear, ...paid])].sort((a, b) => a - b);
  }, [byState, thisYear]);
  const [pickedYear, setPickedYear] = useState<number | null>(null);
  // Nos primeiros dias do ano, sem nada recebido, abre no ano anterior.
  const lastPaidYear = byState.received.reduce(
    (max, d) => Math.max(max, Number((d.payment_date ?? d.paid_at).slice(0, 4))),
    0,
  );
  const year = pickedYear ?? (lastPaidYear || thisYear);
  const stats = useMemo(() => {
    const record = (d: Dividend) => ({
      asset_id: d.asset_id,
      asset_name: d.asset_name,
      amount: d.amount,
      gross_amount: d.gross_amount ?? d.amount,
      net_amount: d.net_amount ?? null,
      amount_native: d.amount_native ?? null,
      currency: d.currency ?? "EUR",
      payment_date: d.payment_date ?? d.paid_at,
      paid_at: d.paid_at,
      // Só passam por aqui os recebidos: o estado gravado pode ser o do dia da sincronização.
      status: "received",
      payment_date_estimated: d.payment_date_estimated ?? false,
      source: d.source ?? null,
      fx_rate: d.fx_rate ?? null,
    });
    // Só o que está confirmado conta como recebido; as estimativas ficam à parte.
    const rows = byState.received.map(record);
    const netSum = (list: Dividend[]) => list.reduce((s, d) => s + netOf(record(d)), 0);
    const byMonth = receivedByMonth(rows);
    const monthly = MONTHS.map((label, i) => ({
      month: label,
      total: byMonth[`${year}-${String(i + 1).padStart(2, "0")}`] ?? 0,
    }));
    return {
      received: totalReceived(rows),
      receivedYear: receivedInYear(rows, year),
      scheduled: netSum(byState.scheduled),
      unconfirmed: totalUnconfirmed(byState.unconfirmed, today),
      byAsset: receivedByAsset(rows),
      byCurrency: receivedByCurrency(rows),
      // A mesma conta do Dashboard: só REITs e ações de dividendos em carteira.
      yoc: portfolioSummary(assets, rows, today).yieldOnCost,
      monthly,
    };
  }, [byState, assets, year, today]);

  const upcoming = [...byState.scheduled].sort((a, b) =>
    (a.payment_date ?? a.paid_at).localeCompare(b.payment_date ?? b.paid_at),
  );

  const sync = async () => {
    setSyncing(true);
    const id = toast.loading("A atualizar dividendos…");
    try {
      const res = (await syncFn({ data: { class: null } })) as {
        inserted: number;
        updated: number;
        unavailable: string[];
      };
      await recalcFn();
      await invalidatePortfolio(queryClient);
      toast.success(
        `${res.inserted} novos, ${res.updated} atualizados${
          res.unavailable.length > 0 ? ` · sem dados: ${res.unavailable.join(", ")}` : ""
        }`,
        { id },
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao atualizar os dividendos.", { id });
    } finally {
      setSyncing(false);
    }
  };

  const runAudit = async () => {
    setAuditing(true);
    const id = toast.loading("A verificar dividendos…");
    try {
      const res = (await auditFn()) as {
        reviewed: number;
        findings: Array<{ assetName: string; issues: string[] }>;
        duplicates: Array<{ assetName: string; count: number }>;
      };
      if (res.findings.length === 0 && res.duplicates.length === 0) {
        toast.success(`${res.reviewed} registos verificados, sem problemas.`, { id });
      } else {
        toast.warning(
          `${res.findings.length} registos com problemas${
            res.duplicates.length > 0 ? ` · ${res.duplicates.length} duplicados` : ""
          }. Usa Atualizar dividendos para os recalcular.`,
          { id },
        );
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na verificação dos dividendos.", { id });
    } finally {
      setAuditing(false);
    }
  };

  /** Erros por campo, calculados a cada alteração (mostrados depois de tocar no campo). */
  const errors = useMemo(() => {
    const e: Partial<Record<"asset" | "amount" | "tax" | "date" | "exDate", string>> = {};
    if (!assetId) e.asset = "Escolhe o ativo que pagou o dividendo.";
    const value = parseNumberPt(amount);
    if (!(value > 0)) e.amount = "Indica o valor bruto (maior que 0).";
    if (tax.trim() !== "" && !(parseNumberPt(tax) >= 0)) e.tax = "O imposto não pode ser negativo.";
    if (tax.trim() !== "" && value > 0 && parseNumberPt(tax) > value)
      e.tax = "O imposto não pode ser maior que o valor bruto.";
    if (!date) e.date = "Indica a data de pagamento.";
    if (exDate && date && exDate > date)
      e.exDate = "A data ex-dividendo é anterior ou igual à de pagamento.";
    return e;
  }, [assetId, amount, tax, date, exDate]);
  const err = (k: keyof typeof errors) => (touched[k] ? errors[k] : undefined);
  const touch = (k: string) => setTouched((t) => ({ ...t, [k]: true }));

  const openForm = () => {
    setTouched({});
    setOpen(true);
  };

  const save = async () => {
    setTouched({ asset: true, amount: true, tax: true, date: true, exDate: true });
    if (Object.keys(errors).length > 0) return;
    const value = parseNumberPt(amount);
    const asset = assets.find((a) => a.id === assetId);
    if (!asset) return;
    const taxValue = parseNumberOr(tax, 0);
    setSaving(true);
    try {
      await createFn({
        data: {
          asset_id: asset.id,
          asset_name: asset.name,
          amount: value,
          paid_at: date,
          ex_date: exDate || null,
          currency: "EUR",
          amount_native: value,
          fx_rate: 1,
          tax_amount: taxValue,
        },
      });
      toast.success("Dividendo registado.");
      setOpen(false);
      setAmount("");
      setTax("");
      await invalidatePortfolio(queryClient);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao registar.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (d: Dividend) => {
    const ok = await confirm({
      title: "Eliminar este dividendo?",
      description: `${d.asset_name ?? "Dividendo"} · ${formatDatePt(d.payment_date ?? d.paid_at)}. Esta ação não pode ser anulada.`,
      confirmLabel: "Eliminar",
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteFn({ data: { id: d.id } });
      await invalidatePortfolio(queryClient);
      toast.success("Registo eliminado.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao eliminar.");
    }
  };

  const filteredDividends = filter === "all" ? dividends : byState[filter];

  const statusBadge = (d: Dividend) => {
    const state = paymentState(d, today);
    if (state === "received") return <Badge tone="gain">Recebido</Badge>;
    if (state === "scheduled") return <Badge>Anunciado</Badge>;
    return <Badge tone="warn">Por confirmar</Badge>;
  };

  const removeButton = (d: Dividend) => (
    <IconButton
      label={`Eliminar dividendo de ${d.asset_name ?? "ativo"} (${formatDatePt(d.payment_date ?? d.paid_at)})`}
      className="hover:bg-destructive/15 hover:text-destructive"
      onClick={() => remove(d)}
    >
      <Trash2 aria-hidden className="h-4 w-4" />
    </IconButton>
  );

  const columns: Column<Dividend>[] = [
    {
      id: "payment",
      header: "Pagamento",
      required: true,
      sortValue: (d) => d.payment_date ?? d.paid_at,
      cell: (d) => (
        <span className="text-muted-foreground">
          {formatDatePt(d.payment_date ?? d.paid_at)}
          {d.payment_date_estimated && (
            <span className="block text-xs" title="Data estimada a partir da ex-dividendo">
              estimada
            </span>
          )}
        </span>
      ),
    },
    {
      id: "ex",
      header: "Ex-dividendo",
      sortValue: (d) => d.ex_date ?? "",
      cell: (d) => <span className="text-muted-foreground">{formatDatePt(d.ex_date)}</span>,
    },
    {
      id: "asset",
      header: "Ativo",
      required: true,
      sortValue: (d) => (d.asset_name ?? "").toLowerCase(),
      cell: (d) => <span className="font-medium">{d.asset_name}</span>,
    },
    {
      id: "qty",
      header: "Qtd. elegível",
      align: "right",
      sortValue: (d) => d.eligible_quantity ?? null,
      cell: (d) => (
        <span className="text-muted-foreground">
          {d.eligible_quantity == null ? "—" : privateQuantity(d.eligible_quantity, hidden)}
        </span>
      ),
    },
    {
      id: "perShare",
      header: "Por ação",
      align: "right",
      defaultHidden: true,
      sortValue: (d) => d.per_share_native ?? null,
      cell: (d) => (
        <span className="text-muted-foreground">
          {d.per_share_native == null
            ? "—"
            : privateMoney(d.per_share_native, (d.currency ?? "EUR").toUpperCase(), hidden)}
        </span>
      ),
    },
    {
      id: "gross",
      header: "Bruto",
      align: "right",
      sortValue: (d) => d.gross_amount ?? d.amount,
      cell: (d) => {
        const cur = (d.currency ?? "EUR").toUpperCase();
        return (
          <span>
            {privateEUR(d.gross_amount ?? d.amount, hidden)}
            {cur !== "EUR" && d.amount_native != null && (
              <span className="block text-xs font-normal text-muted-foreground">
                {privateMoney(d.amount_native, cur, hidden)}
              </span>
            )}
          </span>
        );
      },
    },
    {
      id: "net",
      header: "Líquido",
      align: "right",
      sortValue: (d) => d.net_amount ?? d.gross_amount ?? d.amount,
      cell: (d) => (
        <span className="font-semibold">
          {privateEUR(d.net_amount ?? d.gross_amount ?? d.amount, hidden)}
        </span>
      ),
    },
    {
      id: "status",
      header: "Estado",
      sortValue: (d) => paymentState(d, today),
      cell: statusBadge,
    },
    {
      id: "actions",
      header: <span className="sr-only">Ações</span>,
      required: true,
      cell: (d) => <div className="flex justify-end">{removeButton(d)}</div>,
    },
  ];

  const renderCard = (d: Dividend) => (
    <div className="-mr-2 flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium leading-snug">{d.asset_name}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {formatDatePt(d.payment_date ?? d.paid_at)}
          {d.payment_date_estimated ? " (estimada)" : ""}
          {/* «Recebido» é o normal: só se assinala o que ainda falta. */}
          {paymentState(d, today) !== "received" && statusBadge(d)}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className="num text-sm font-semibold">{privateEUR(netOf(d as never), hidden)}</p>
        <p className="num text-xs text-muted-foreground">
          bruto {privateEUR(grossOf(d as never), hidden)}
        </p>
      </div>
      {removeButton(d)}
    </div>
  );

  // Com a leitura falhada, os totais seriam 0,00 €: mostra-se só o erro.
  const receivedView = isError ? (
    <ErrorState onRetry={() => void refetch()} />
  ) : (
    <>
      <div className="metric-row">
        <MetricCard
          label={`Recebidos em ${year}`}
          value={privateEUR(stats.receivedYear, hidden)}
          sub="Líquido de impostos retidos"
          loading={isLoading}
        />
        <MetricCard
          label="Total recebido"
          value={privateEUR(stats.received, hidden)}
          sub="Líquido, desde o início"
          loading={isLoading}
        />
        <MetricCard
          label="Anunciados"
          value={privateEUR(stats.scheduled, hidden)}
          sub="Líquido, ainda por receber"
          loading={isLoading}
        />
        <MetricCard
          label={
            <>
              Yield sobre o custo{" "}
              <InfoTip label="O que é o yield sobre o custo?">
                Dividendos líquidos dos últimos 12 meses a dividir pelo que investiste. Conta só os
                REITs e as ações de dividendos que tens em carteira, como no Painel.
              </InfoTip>
            </>
          }
          value={stats.yoc == null ? "—" : formatPct(stats.yoc, 2)}
          sub="REITs e ações de dividendos, 12 meses"
          loading={isLoading || assetsLoading}
        />
      </div>

      {byState.unconfirmed.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <p className="min-w-0 basis-full sm:flex-1 sm:basis-0">
            <span className="font-medium">
              {byState.unconfirmed.length === 1
                ? "1 dividendo por confirmar"
                : `${byState.unconfirmed.length} dividendos por confirmar`}
            </span>{" "}
            ({privateEUR(stats.unconfirmed, hidden)}): a data estimada já passou, mas falta o
            extrato da XTB. Não {byState.unconfirmed.length === 1 ? "conta" : "contam"} como
            recebido{byState.unconfirmed.length === 1 ? "" : "s"}.
          </p>
          <Link to="/importar" className="py-1 font-medium underline underline-offset-2">
            Importar extrato
          </Link>
        </div>
      )}

      {Object.keys(stats.byCurrency).length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Bruto por moeda de origem:</span>
          {Object.entries(stats.byCurrency).map(([cur, total]) => (
            <Badge key={cur} className="px-3 py-1 text-xs">
              {privateMoney(total, cur, hidden)}
            </Badge>
          ))}
        </div>
      )}

      <Card
        title={`Recebidos por mês em ${year}`}
        description="Valor líquido, pela data de pagamento."
        action={
          years.length > 1 ? (
            <Segmented
              label="Ano do gráfico"
              value={year}
              options={years.map((y) => ({ value: y, label: String(y) }))}
              onChange={setPickedYear}
            />
          ) : undefined
        }
      >
        <ChartFrame
          label={`Dividendos recebidos em cada mês de ${year}`}
          loading={isLoading}
          empty={stats.monthly.every((m) => m.total === 0)}
          emptyLabel={`Ainda não há dividendos recebidos em ${year}.`}
        >
          <BarChart data={stats.monthly}>
            <CartesianGrid {...GRID_PROPS} />
            <XAxis
              dataKey="month"
              tick={AXIS_TICK}
              axisLine={AXIS_LINE}
              tickLine={false}
              interval="preserveStart"
              minTickGap={8}
            />
            <YAxis
              tick={AXIS_TICK}
              axisLine={false}
              tickLine={false}
              width={52}
              tickFormatter={(v: number) => (hidden ? "•" : formatEURCompact(v))}
            />
            <Tooltip
              cursor={{ fill: "var(--color-accent)", opacity: 0.4 }}
              content={
                <ChartTooltip
                  labelFormatter={(month) =>
                    formatChartMonth(
                      `${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, "0")}`,
                    )
                  }
                  valueFormatter={(v) => privateEUR(v, hidden)}
                />
              }
            />
            <Bar
              dataKey="total"
              name="Recebido"
              {...chartPaint(VALUE_COLOR)}
              radius={[4, 4, 0, 0]}
              maxBarSize={32}
              isAnimationActive={false}
            />
          </BarChart>
        </ChartFrame>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Dividendos por ativo" description="Líquido, desde o início.">
          {stats.byAsset.length === 0 ? (
            <p className="text-sm text-muted-foreground">Ainda sem dividendos recebidos.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {stats.byAsset.map((a) => (
                <li
                  key={a.assetId ?? a.assetName}
                  className="flex items-center justify-between gap-3"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate" title={a.assetName}>
                      {a.assetName}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {a.count} {a.count === 1 ? "pagamento" : "pagamentos"}
                    </span>
                  </span>
                  <span className="num shrink-0 font-medium text-success">
                    {privateEUR(a.total, hidden)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Anunciados, por receber"
          action={
            <button
              type="button"
              onClick={() => setTab("calendario")}
              className="-my-2 py-2 font-medium text-primary hover:underline"
            >
              Ver calendário
            </button>
          }
        >
          {upcoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sem pagamentos anunciados.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {(allUpcoming ? upcoming : upcoming.slice(0, 8)).map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate" title={d.asset_name}>
                      {d.asset_name}
                    </span>
                    <span className="num block text-xs text-muted-foreground">
                      {formatDatePt(d.payment_date ?? d.paid_at)}
                      {d.payment_date_estimated ? " (data estimada)" : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="num block font-medium">
                      {privateEUR(netOf(d as never), hidden)}
                    </span>
                    <span className="num block text-xs text-muted-foreground">
                      bruto {privateEUR(grossOf(d as never), hidden)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {upcoming.length > 8 && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-2"
              aria-expanded={allUpcoming}
              onClick={() => setAllUpcoming((v) => !v)}
            >
              {allUpcoming ? "Ver menos" : `Ver os ${upcoming.length}`}
            </Button>
          )}
        </Card>
      </div>

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="A carregar dividendos"
          className="space-y-2 rounded-xl border border-border bg-card p-4"
        >
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : dividends.length === 0 ? (
        <EmptyState
          title="Ainda sem dividendos registados"
          description="Atualiza os dividendos dos teus ativos ou regista manualmente o primeiro pagamento."
          action={
            <Button onClick={sync} loading={syncing}>
              {!syncing && <RefreshCw aria-hidden className="h-4 w-4" />}
              Atualizar dividendos
            </Button>
          }
        />
      ) : (
        <section aria-labelledby="hist-dividendos" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="hist-dividendos" className="text-base font-semibold">
              Histórico
            </h2>
            <Segmented
              label="Filtrar por estado"
              value={filter}
              options={[
                { value: "all", label: `Todos (${dividends.length})` },
                { value: "received", label: `Recebidos (${byState.received.length})` },
                ...(byState.unconfirmed.length > 0
                  ? [
                      {
                        value: "unconfirmed" as const,
                        label: `Por confirmar (${byState.unconfirmed.length})`,
                      },
                    ]
                  : []),
                { value: "scheduled", label: `Anunciados (${upcoming.length})` },
              ]}
              onChange={setFilter}
              className="bg-card"
            />
          </div>
          <DataTable
            rows={filteredDividends}
            columns={columns}
            rowKey={(d) => d.id}
            caption="Histórico de dividendos"
            storageKey="dividends"
            defaultSort={{ id: "payment", dir: "desc" }}
            searchText={(d) => `${d.asset_name ?? ""} ${formatDatePt(d.payment_date ?? d.paid_at)}`}
            searchPlaceholder="Pesquisar por ativo ou data…"
            pageSize={25}
            emptyTitle="Sem dividendos neste filtro"
            emptyDescription="Experimenta outro filtro ou limpa a pesquisa."
            renderCard={renderCard}
          />
        </section>
      )}
    </>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dividendos"
        subtitle="Recebidos, anunciados e projetados. Líquido é depois do imposto retido na fonte."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={sync}
              loading={syncing}
              aria-label="Atualizar dividendos"
              className="px-3 sm:px-4"
            >
              {!syncing && <RefreshCw aria-hidden className="h-4 w-4" />}
              Atualizar<span className="-ml-1 hidden sm:inline"> dividendos</span>
            </Button>
            <Button onClick={openForm} aria-label="Registar dividendo" className="px-3 sm:px-4">
              <Plus aria-hidden className="h-4 w-4" />
              Registar<span className="-ml-1 hidden sm:inline"> dividendo</span>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label="Mais ações" className="border border-border">
                  <Ellipsis aria-hidden className="h-4 w-4" />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={auditing} onSelect={() => void runAudit()}>
                  <ShieldCheck aria-hidden />
                  Verificar dividendos
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      />

      <PageTabs
        label="Vistas de dividendos"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "recebidos", label: "Recebidos", content: receivedView },
          { id: "calendario", label: "Calendário", content: <DividendCalendarPanel /> },
        ]}
      />

      <Modal open={open} onClose={() => setOpen(false)} title="Registar dividendo">
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="space-y-4"
        >
          <Field label="Ativo" required error={err("asset")}>
            <SelectInput
              value={assetId}
              onChange={(e) => {
                setAssetId(e.target.value);
                touch("asset");
              }}
              onBlur={() => touch("asset")}
            >
              <option value="">Escolher ativo…</option>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </SelectInput>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Valor bruto (€)" required error={err("amount")}>
              <TextInput
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                onBlur={() => touch("amount")}
                placeholder="0,00"
              />
            </Field>
            <Field
              label="Imposto retido (€)"
              error={err("tax")}
              hint="Opcional. Se ficar vazio, não há retenção."
            >
              <TextInput
                inputMode="decimal"
                autoComplete="off"
                value={tax}
                onChange={(e) => setTax(e.target.value)}
                onBlur={() => touch("tax")}
                placeholder="0,00"
              />
            </Field>
            <Field label="Data ex-dividendo" error={err("exDate")}>
              <TextInput
                type="date"
                value={exDate}
                onChange={(e) => setExDate(e.target.value)}
                onBlur={() => touch("exDate")}
              />
            </Field>
            <Field label="Data de pagamento" required error={err("date")}>
              <TextInput
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                onBlur={() => touch("date")}
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={saving}>
              Registar
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
