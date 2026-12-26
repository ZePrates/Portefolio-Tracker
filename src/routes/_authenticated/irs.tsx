import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo } from "react";
import { Download, TriangleAlert } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  Delta,
  ErrorState,
  Field,
  KpiGridSkeleton,
  MetricCard,
  PageHeader,
  SelectInput,
} from "@/components/ui-bits";
import { DataTable, type Column } from "@/components/data-table";
import { usePrivateMode } from "@/components/private-mode";
import { getTaxReport } from "@/lib/tax.functions";
import type { CapitalGainLine, DividendTaxLine, UnconfirmedDividend } from "@/lib/tax-report";
import { taxReportCsv } from "@/lib/csv";
import { downloadTextFile } from "@/lib/download";
import { formatDatePt, formatPct, formatQuantity } from "@/lib/format";
import { todayLisbon } from "@/lib/dates";
import {
  countryWithCode,
  defaultTaxYear,
  incomeEntries,
  plainAmount,
  toTsv,
  type IncomeEntry,
} from "@/lib/irs-summary";
import { privateEUR, privateText } from "@/components/private-value";
import { CopyAmount, CopyTableButton } from "@/components/copy-value";
import { TaxYearOptionsPanel } from "@/components/tax-year-options";
import { TaxDocumentsPanel, useTaxDocuments } from "@/components/tax-documents-panel";
import { hasOfficialTotals, reconcileDocument } from "@/lib/tax-rules";

const FIXED_NOTICES = [
  "A exclusão parcial por detenção (art. 43.º, n.º 5) é calculada por lote; confirma com o contabilista a aplicação a lotes adquiridos antes de 2025.",
  "Anexo G ou J para o XTB: confirma no relatório do XTB (há sucursal em Portugal).",
  "Englobamento de dividendos a 50 % (art. 40.º-A): aplica-se a lucros distribuídos por entidades residentes em PT/UE/EEE; confirma para distribuições de ETFs.",
  "Crédito do imposto pago lá fora (art. 81.º): na estimativa só desconta até ao limite da convenção com cada país; o que foi retido a mais pede-se de volta nesse país.",
  "FIFO por entidade depositária (art. 43.º, n.º 9): a app aplica FIFO por ativo — correto enquanto cada ativo estiver num só broker.",
];

export const Route = createFileRoute("/_authenticated/irs")({
  head: () => ({
    meta: [
      { title: "Resumo fiscal (IRS) — Portefólio Tracker" },
      {
        name: "description",
        content:
          "Mais-valias (método FIFO) e dividendos do ano, organizados pelos Anexos G, J e E do IRS, com estimativa de imposto.",
      },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { ano?: number } => {
    const ano = Number(search["ano"]);
    return Number.isInteger(ano) && ano >= 2000 && ano <= 2100 ? { ano } : {};
  },
  component: IrsPage,
});

/** Linha de mais-valias com uma chave própria: dois lotes podem ter as mesmas datas e quantidade. */
type GainRow = CapitalGainLine & { rowId: string };

/** Avisos do cálculo com montantes dentro do texto: no modo privado ficam desfocados. */
function maskAmounts(text: string, hidden: boolean) {
  return text
    .split(/(\d[\d.\s]*,\d{2}\s*€)/)
    .map((part, i) => (i % 2 === 1 ? <span key={i}>{privateText(part, hidden)}</span> : part));
}

const ANNEX_LABEL = { G: "Anexo G", J: "Anexo J", E: "Anexo E" } as const;

function IrsPage() {
  const { hidden } = usePrivateMode();
  const fetchTax = useServerFn(getTaxReport);
  const today = todayLisbon();
  const thisYear = Number(today.slice(0, 4));
  const { ano } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const year = ano ?? defaultTaxYear(today);
  const setYear = (y: number) => void navigate({ search: { ano: y }, replace: true });
  const years = useMemo(() => {
    const list = Array.from({ length: 7 }, (_, i) => thisYear - i);
    return list.includes(year) ? list : [...list, year].sort((a, b) => b - a);
  }, [thisYear, year]);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["tax", year],
    queryFn: () => fetchTax({ data: { year, marginalRate: null } }),
  });
  const docsQuery = useTaxDocuments(year);
  const documents = docsQuery.data ?? [];
  const hasXtbTotals = documents.some((d) => d.source === "xtb" && hasOfficialTotals(d));

  const gains = useMemo<GainRow[]>(
    () => (data?.capitalGains ?? []).map((l, i) => ({ ...l, rowId: `${l.assetId}-${i}` })),
    [data?.capitalGains],
  );
  const entries = useMemo(() => (data ? incomeEntries(data) : []), [data]);

  const gainColumns: Column<GainRow>[] = [
    {
      id: "asset",
      header: "Ativo",
      required: true,
      sortValue: (l) => l.assetName.toLowerCase(),
      cell: (l) => (
        <div className="max-w-[18rem]">
          <p className="font-medium">{l.assetName}</p>
          <p className="text-xs text-muted-foreground">
            {ANNEX_LABEL[l.annex]} · {l.code}
            {l.country ? ` · ${l.country}` : ""}
            {l.isin ? ` · ${l.isin}` : ""}
          </p>
        </div>
      ),
    },
    {
      id: "acq",
      header: "Aquisição",
      sortValue: (l) => l.acquisitionDate,
      cell: (l) => formatDatePt(l.acquisitionDate),
    },
    {
      id: "real",
      header: "Realização",
      sortValue: (l) => l.realizationDate,
      cell: (l) => formatDatePt(l.realizationDate),
    },
    {
      id: "qty",
      header: "Qtd.",
      align: "right",
      defaultHidden: true,
      sortValue: (l) => l.quantity,
      cell: (l) => formatQuantity(l.quantity),
    },
    {
      id: "acqValue",
      header: "Valor aquisição",
      align: "right",
      sortValue: (l) => l.acquisitionValue,
      cell: (l) => (
        <CopyAmount value={l.acquisitionValue} label="Valor de aquisição" hidden={hidden} />
      ),
    },
    {
      id: "realValue",
      header: "Valor realização",
      align: "right",
      sortValue: (l) => l.realizationValue,
      cell: (l) => (
        <CopyAmount value={l.realizationValue} label="Valor de realização" hidden={hidden} />
      ),
    },
    {
      id: "expenses",
      header: "Despesas",
      align: "right",
      sortValue: (l) => l.expenses,
      cell: (l) => <CopyAmount value={l.expenses} label="Despesas e encargos" hidden={hidden} />,
    },
    {
      id: "gain",
      header: "Mais/menos-valia",
      align: "right",
      required: true,
      sortValue: (l) => l.gain,
      cell: (l) => (
        <span className="flex flex-col items-end gap-0.5">
          <Delta value={l.gain}>{privateEUR(l.gain, hidden)}</Delta>
          {l.shortTerm && <Badge tone="warn">&lt; 365 dias</Badge>}
          {l.excludedPct > 0 && (
            <Badge tone="info">−{Math.round(l.excludedPct * 100)} % (art. 43.º/5)</Badge>
          )}
        </span>
      ),
    },
    {
      id: "taxable",
      header: "Ganho tributável",
      align: "right",
      sortValue: (l) => l.taxableGain,
      cell: (l) => (
        <span className="flex flex-col items-end">
          {privateEUR(l.taxableGain, hidden)}
          <span className="text-xs text-muted-foreground">
            {l.holdingYears} {l.holdingYears === 1 ? "ano" : "anos"}
          </span>
        </span>
      ),
    },
  ];

  const gainCard = (l: GainRow) => (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium leading-snug">{l.assetName}</p>
          <p className="text-xs text-muted-foreground">
            {ANNEX_LABEL[l.annex]} · {l.code} · {countryWithCode(l.country)}
          </p>
        </div>
        <Delta value={l.gain} className="shrink-0">
          {privateEUR(l.gain, hidden)}
        </Delta>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-xs">
        <div>
          <dt className="text-muted-foreground">Aquisição</dt>
          <dd className="num font-medium">
            <span className="block">{formatDatePt(l.acquisitionDate)}</span>
            <CopyAmount value={l.acquisitionValue} label="Valor de aquisição" hidden={hidden} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Realização</dt>
          <dd className="num font-medium">
            <span className="block">{formatDatePt(l.realizationDate)}</span>
            <CopyAmount value={l.realizationValue} label="Valor de realização" hidden={hidden} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Despesas e encargos</dt>
          <dd className="font-medium">
            <CopyAmount value={l.expenses} label="Despesas e encargos" hidden={hidden} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Quantidade</dt>
          <dd className="num font-medium">{formatQuantity(l.quantity)}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-1">
        {l.shortTerm && <Badge tone="warn">Detido há menos de 365 dias</Badge>}
        {l.excludedPct > 0 && (
          <Badge tone="info">
            −{Math.round(l.excludedPct * 100)} % (art. 43.º/5) · tributável{" "}
            {privateEUR(l.taxableGain, hidden)}
          </Badge>
        )}
      </div>
    </div>
  );

  const dividendColumns: Column<DividendTaxLine>[] = [
    {
      id: "asset",
      header: "Ativo",
      required: true,
      sortValue: (l) => l.assetName.toLowerCase(),
      cell: (l) => (
        <div>
          <p className="font-medium">{l.assetName}</p>
          <p className="text-xs text-muted-foreground">
            {ANNEX_LABEL[l.annex]} · {l.code}
            {` · ${countryWithCode(l.country)}`} · {l.count}{" "}
            {l.count === 1 ? "pagamento" : "pagamentos"}
          </p>
        </div>
      ),
    },
    {
      id: "gross",
      header: "Bruto",
      align: "right",
      sortValue: (l) => l.gross,
      cell: (l) => privateEUR(l.gross, hidden),
    },
    {
      id: "tax",
      header: "Imposto retido",
      align: "right",
      sortValue: (l) => l.taxWithheld,
      cell: (l) => privateEUR(l.taxWithheld, hidden),
    },
    {
      id: "net",
      header: "Líquido",
      align: "right",
      sortValue: (l) => l.net,
      cell: (l) => privateEUR(l.net, hidden),
    },
  ];

  const dividendCard = (l: DividendTaxLine) => (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium leading-snug">{l.assetName}</p>
          <p className="text-xs text-muted-foreground">
            {ANNEX_LABEL[l.annex]} · {l.code} · {countryWithCode(l.country)}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="num font-semibold">{privateEUR(l.gross, hidden)}</p>
          <p className="num text-xs text-muted-foreground">
            retido {privateEUR(l.taxWithheld, hidden)}
          </p>
        </div>
      </div>
    </div>
  );

  const t = data?.totals;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Resumo fiscal (IRS)"
        subtitle={
          year >= thisYear
            ? `O ano de ${year} ainda está a decorrer: os valores vão até ${formatDatePt(today)}.`
            : `Ano completo. A declaração de ${year} entrega-se de 1 de abril a 30 de junho de ${year + 1}.`
        }
        actions={
          <Button
            variant="outline"
            disabled={!data || docsQuery.isLoading}
            onClick={() =>
              data &&
              downloadTextFile(
                `resumo-fiscal-${year}.csv`,
                taxReportCsv(
                  data,
                  documents.map((d) => ({
                    ...d,
                    reconciliation: hasOfficialTotals(d) ? reconcileDocument(d, data.bySource) : [],
                  })),
                ),
              )
            }
          >
            <Download aria-hidden className="h-4 w-4" />
            Exportar CSV
          </Button>
        }
      />

      <Field label="Ano fiscal" className="max-w-56">
        <SelectInput value={year} onChange={(e) => setYear(Number(e.target.value))}>
          {years.map((y) => (
            <option key={y} value={y}>
              {y === thisYear ? `${y} (a decorrer)` : y}
            </option>
          ))}
        </SelectInput>
      </Field>

      {isError ? (
        <ErrorState onRetry={() => void refetch()} />
      ) : isLoading || !data || !t ? (
        <KpiGridSkeleton count={4} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
            <MetricCard
              label="Mais-valias líquidas"
              value={privateEUR(t.netGains, hidden)}
              sub={
                <>
                  tributável {privateEUR(t.taxableNetGains, hidden)} · realização{" "}
                  {privateEUR(t.realizationValue, hidden)}
                </>
              }
              tone={t.netGains > 0 ? "positive" : t.netGains < 0 ? "negative" : "default"}
            />
            <MetricCard
              label="Dividendos brutos"
              value={privateEUR(t.dividendsGross, hidden)}
              sub={<>líquidos {privateEUR(t.dividendsNet, hidden)}</>}
            />
            <MetricCard
              label="Imposto retido na fonte"
              value={privateEUR(t.dividendsTaxWithheld, hidden)}
              sub="dividendos"
            />
            <MetricCard
              label="Estimativa de imposto"
              value={
                data.estimate.total == null ? "Sem dados" : privateEUR(data.estimate.total, hidden)
              }
              sub={
                <>
                  {data.estimate.mode === "aggregated"
                    ? "com englobamento"
                    : data.estimate.mode === "mixed"
                      ? "autónoma + englobamento obrigatório"
                      : "tributação autónoma a 28 %"}
                  {data.estimate.mode !== "autonomous" && (
                    <> · autónoma {privateEUR(data.autonomous.total, hidden)}</>
                  )}
                  {data.aggregated && (
                    <>
                      {" "}
                      · englobamento {formatPct(data.aggregated.marginalRate * 100, 1)}:{" "}
                      {privateEUR(data.aggregated.total, hidden)}
                    </>
                  )}
                </>
              }
            />
          </div>

          {hasXtbTotals && (
            <div className="rounded-lg border border-info/40 bg-info/10 p-3 text-sm">
              Tens um relatório oficial da XTB com totais: usa os valores oficiais na declaração e
              vê as diferenças em{" "}
              <a href="#irs-docs" className="font-medium underline underline-offset-2">
                Relatórios oficiais {year}
              </a>
              .
            </div>
          )}

          <DeclarationCard year={year} entries={entries} gains={gains} hidden={hidden} />

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-border bg-card p-3 text-sm">
              <p className="font-medium">
                Menos-valias reportadas disponíveis:{" "}
                {privateEUR(data.lossCarryforward.available, hidden)}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {data.optedAggregation
                  ? `Aplicadas em ${year}: `
                  : "Só podem ser usadas em anos com englobamento (5 anos). "}
                {data.optedAggregation && privateEUR(data.lossCarryforward.applied, hidden)}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-card p-3 text-sm">
              <p className="font-medium">Englobamento obrigatório (&lt; 365 dias)</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {data.mandatoryAggregation == null
                  ? "Indica o rendimento coletável nas opções do ano para verificar."
                  : data.mandatoryAggregation.applies
                    ? "Aplica-se: o saldo de curto prazo é englobado à taxa marginal."
                    : "Não se aplica neste ano."}{" "}
                {data.mandatoryAggregation && (
                  <>
                    Limite do último escalão:{" "}
                    {privateEUR(data.mandatoryAggregation.threshold, false)}
                  </>
                )}
              </p>
            </div>
          </div>

          {data.warnings.length > 0 && (
            <div
              role="alert"
              className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"
            >
              <p className="flex items-center gap-2 font-medium">
                <TriangleAlert aria-hidden className="h-4 w-4 text-warning" />
                Avisos
              </p>
              <ul className="mt-1 list-inside list-disc space-y-0.5 text-muted-foreground">
                {data.warnings.map((w) => (
                  <li key={w}>{maskAmounts(w, hidden)}</li>
                ))}
              </ul>
            </div>
          )}

          <TaxYearOptionsPanel
            key={`${year}-${data.settings?.updated_at ?? "novo"}`}
            year={year}
            settings={data.settings}
            onSaved={() => void refetch()}
          />

          <section aria-labelledby="irs-gains" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="irs-gains" className="scroll-mt-20 text-base font-semibold">
                Mais-valias {year} ({data.capitalGains.length})
              </h2>
              {gains.length > 0 && (
                <CopyTableButton
                  what={`Mais-valias de ${year}`}
                  disabled={hidden}
                  text={() => gainsTsv(gains)}
                />
              )}
            </div>
            {data.capitalGains.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border bg-card/50 px-4 py-8 text-center text-sm text-muted-foreground">
                Sem vendas em {year}: não há mais-valias a declarar.
              </p>
            ) : (
              <DataTable
                rows={gains}
                columns={gainColumns}
                rowKey={(l) => l.rowId}
                caption={`Mais-valias de ${year} por lote`}
                storageKey="irs-gains"
                defaultSort={{ id: "real", dir: "asc" }}
                searchText={(l) => `${l.assetName} ${l.isin ?? ""}`}
                pageSize={25}
                renderCard={gainCard}
              />
            )}
          </section>

          <section aria-labelledby="irs-divs" className="space-y-3">
            <h2 id="irs-divs" className="text-base font-semibold">
              Dividendos {year} ({data.dividends.length})
            </h2>
            {data.dividends.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border bg-card/50 px-4 py-8 text-center text-sm text-muted-foreground">
                Sem dividendos recebidos em {year}.
              </p>
            ) : (
              <DataTable
                rows={data.dividends}
                columns={dividendColumns}
                rowKey={(l) => `${l.assetId ?? l.assetName}-${l.code}`}
                caption={`Dividendos de ${year} por ativo`}
                defaultSort={{ id: "gross", dir: "desc" }}
                pageSize={25}
                renderCard={dividendCard}
              />
            )}
          </section>

          {data.unconfirmedDividends.length > 0 && (
            <UnconfirmedCard year={year} rows={data.unconfirmedDividends} hidden={hidden} />
          )}

          {(data.interest.length > 0 || data.bonuses.length > 0) && (
            <section aria-labelledby="irs-p2p" className="space-y-3">
              <h2 id="irs-p2p" className="text-base font-semibold">
                Juros P2P {year}
              </h2>
              <ul className="divide-y divide-border rounded-xl border border-border bg-card">
                {data.interest.map((l) => (
                  <li
                    key={`${l.assetId ?? l.assetName}-${l.code}`}
                    className="flex items-start justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="font-medium leading-snug">{l.assetName}</p>
                      <p className="text-xs text-muted-foreground">
                        {ANNEX_LABEL[l.annex]} · quadro 8A · {l.code} (juros sem retenção em
                        Portugal) · {countryWithCode(l.country)} · {l.count}{" "}
                        {l.count === 1 ? "pagamento" : "pagamentos"}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="num font-semibold">{privateEUR(l.gross, hidden)}</p>
                      <p className="num text-xs text-muted-foreground">
                        imposto a 28 % {privateEUR(l.gross * 0.28, hidden)}
                      </p>
                    </div>
                  </li>
                ))}
                {data.bonuses.map((b) => (
                  <li
                    key={`bonus-${b.assetId ?? b.assetName}`}
                    className="flex items-start justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="font-medium leading-snug">{b.assetName} · bónus</p>
                      <p className="text-xs text-muted-foreground">
                        Fora do total de juros: confirma o enquadramento antes de declarar.
                      </p>
                    </div>
                    <p className="num shrink-0 font-semibold">{privateEUR(b.amount, hidden)}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <TaxDocumentsPanel
            error={docsQuery.isError}
            loading={docsQuery.isLoading}
            year={year}
            appTotals={data.bySource}
            hidden={hidden}
            documents={documents}
            onChanged={() => void docsQuery.refetch()}
          />

          <div className="rounded-lg border border-border bg-card/50 p-3 text-xs text-muted-foreground">
            <p className="mb-1 font-medium text-foreground">Notas importantes</p>
            <ul className="list-inside list-disc space-y-0.5">
              {FIXED_NOTICES.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>

          <p className="text-xs text-muted-foreground">
            Estimativa informativa calculada com os dados registados nesta app (câmbio da data de
            cada operação, método FIFO). Não substitui a declaração oficial nem aconselhamento
            fiscal: confirma os valores com o extrato do broker e com um contabilista antes de
            entregar o IRS.
          </p>
        </>
      )}
    </div>
  );
}

/** Dividendos à espera do extrato: não contam para o ano enquanto não se confirmarem. */
function UnconfirmedCard({
  year,
  rows,
  hidden,
}: {
  year: number;
  rows: UnconfirmedDividend[];
  hidden: boolean;
}) {
  return (
    <Card
      title={`Dividendos por confirmar (${rows.length})`}
      description={`Estimativas que ficam fora dos totais de ${year}. O extrato da XTB confirma o valor e a data.`}
      action={
        <Link to="/importar" className="py-1 font-medium underline underline-offset-2">
          Importar extrato
        </Link>
      }
    >
      <ul className="divide-y divide-border/60">
        {rows.map((r) => (
          <li
            key={`${r.assetId ?? r.assetName}-${r.exDate ?? ""}-${r.paymentDate}`}
            className="flex items-start justify-between gap-3 py-2.5 text-sm first:pt-0 last:pb-0"
          >
            <div className="min-w-0">
              <p className="font-medium">{r.assetName}</p>
              <p className="num text-xs text-muted-foreground">
                pagamento estimado {formatDatePt(r.paymentDate)}
              </p>
              {r.yearUncertain && (
                <Badge tone="warn" className="mt-1">
                  pode contar noutro ano
                </Badge>
              )}
            </div>
            <span className="num shrink-0 text-right">
              {privateEUR(r.gross, hidden)}
              <span className="block text-xs text-muted-foreground">bruto estimado</span>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Mais-valias por lote, na ordem dos campos da declaração, para colar numa folha de cálculo. */
function gainsTsv(rows: GainRow[]): string {
  return toTsv([
    [
      "Anexo",
      "Código",
      "País",
      "Ativo",
      "ISIN",
      "Data realização",
      "Valor realização",
      "Data aquisição",
      "Valor aquisição",
      "Despesas",
    ],
    ...rows.map((l) => [
      ANNEX_LABEL[l.annex],
      l.code,
      countryWithCode(l.country),
      l.assetName,
      l.isin ?? "",
      formatDatePt(l.realizationDate),
      plainAmount(l.realizationValue),
      formatDatePt(l.acquisitionDate),
      plainAmount(l.acquisitionValue),
      plainAmount(l.expenses),
    ]),
  ]);
}

/**
 * O que se escreve na declaração, já somado: rendimentos por anexo, código e
 * país. As mais-valias declaram-se lote a lote e ficam na lista mais abaixo.
 */
function DeclarationCard({
  year,
  entries,
  gains,
  hidden,
}: {
  year: number;
  entries: IncomeEntry[];
  gains: GainRow[];
  hidden: boolean;
}) {
  if (entries.length === 0 && gains.length === 0) return null;
  return (
    <Card
      title="Para passar à declaração"
      description="Toca num valor para o copiar. Dividendos e juros já vêm somados por anexo, código e país."
    >
      {entries.length > 0 && (
        <ul className="divide-y divide-border/60">
          {entries.map((e) => (
            <li
              key={`${e.annex}-${e.code}-${e.country ?? "?"}`}
              className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1 py-3 first:pt-0"
            >
              <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                <p className="text-sm font-medium">
                  {ANNEX_LABEL[e.annex]}
                  {e.annex === "J" ? " · quadro 8A" : ""} · {e.code} · {countryWithCode(e.country)}
                </p>
                <p className="text-xs text-muted-foreground">{e.assets.join(", ")}</p>
              </div>
              <dl className="flex gap-x-6 text-sm">
                <div>
                  <dt className="text-xs text-muted-foreground">Rendimento bruto</dt>
                  <dd className="font-medium">
                    <CopyAmount value={e.gross} label="Rendimento bruto" hidden={hidden} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {e.annex === "J" ? "Imposto pago lá fora" : "Retenção na fonte"}
                  </dt>
                  <dd className="font-medium">
                    <CopyAmount value={e.taxWithheld} label="Imposto retido" hidden={hidden} />
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-sm text-muted-foreground">
        {gains.length > 0 ? (
          <>
            Mais-valias: {gains.length} {gains.length === 1 ? "lote" : "lotes"} a declarar um a um,{" "}
            <a href="#irs-gains" className="font-medium text-foreground underline">
              na lista abaixo
            </a>
            .
          </>
        ) : (
          `Sem vendas em ${year}: não há mais-valias a declarar.`
        )}
      </p>
    </Card>
  );
}
