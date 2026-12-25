/**
 * Exportação CSV em formato português — lógica pura.
 * Separador ";", vírgula decimal sem separador de milhares (o Excel PT lê
 * diretamente como número), datas dd/mm/aaaa e BOM UTF-8 para acentos.
 */

import { formatDatePt } from "@/lib/format";
import type { TaxReport } from "@/lib/tax-report";
import { holdingExclusionApplies, type ReconciliationRow } from "@/lib/tax-rules";

export interface CsvTaxDocument {
  source: string;
  title: string;
  file_name?: string | null;
  created_at: string;
  reconciliation: ReconciliationRow[];
}

const SOURCE_LABEL: Record<string, string> = {
  xtb: "XTB",
  scramble: "Scramble",
  elementum: "Elementum",
  other: "Outro",
};

export type CsvType = "text" | "number" | "money" | "percent" | "date";

export interface CsvColumn<T> {
  header: string;
  value: (row: T) => string | number | null | undefined;
  type?: CsvType;
  /** Casas decimais para number (por omissão 6, sem zeros à direita). */
  decimals?: number;
}

const BOM = String.fromCharCode(0xfeff);

function numberPt(n: number, decimals: number, fixed: boolean): string {
  if (!Number.isFinite(n)) return "";
  const s = fixed ? n.toFixed(decimals) : String(Number(n.toFixed(decimals)));
  return s.replace(".", ",");
}

/** Texto que o Excel executaria como fórmula ("=…", "+…", "@…") sai com um apóstrofo. */
function safeText(s: string): string {
  return /^[=+\-@\t\r]/.test(s) && s.length > 1 ? `'${s}` : s;
}

export function formatCsvCell(
  value: string | number | null | undefined,
  type: CsvType = "text",
  decimals = 6,
): string {
  if (value == null || value === "") return "";
  switch (type) {
    case "money":
      return numberPt(Number(value), 2, true);
    case "percent":
      return numberPt(Number(value), 2, true);
    case "number":
      return numberPt(Number(value), decimals, false);
    case "date": {
      const s = formatDatePt(String(value));
      return s === "—" ? "" : s;
    }
    default:
      return safeText(String(value));
  }
}

function quote(cell: string): string {
  return /[;"\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

export function toCsvPt<T>(
  rows: T[],
  columns: CsvColumn<T>[],
  opts: { bom?: boolean } = {},
): string {
  const lines = [columns.map((c) => quote(c.header)).join(";")];
  for (const r of rows) {
    lines.push(columns.map((c) => quote(formatCsvCell(c.value(r), c.type, c.decimals))).join(";"));
  }
  return (opts.bom === false ? "" : BOM) + lines.join("\r\n") + "\r\n";
}

/* ------------------------------------------------------------------ */
/* Resumo fiscal                                                       */
/* ------------------------------------------------------------------ */

/** Resumo fiscal: secção de mais-valias seguida da de dividendos. */
export function taxReportCsv(report: TaxReport, documents: CsvTaxDocument[] = []): string {
  const body = taxReportBodyCsv(report);
  if (documents.length === 0) return body;
  const docs = toCsvPt(
    documents,
    [
      { header: "Fonte", value: (d) => SOURCE_LABEL[d.source] ?? d.source },
      { header: "Título", value: (d) => d.title },
      { header: "Ficheiro", value: (d) => d.file_name ?? "" },
      { header: "Carregado em", value: (d) => d.created_at.slice(0, 10), type: "date" },
    ],
    { bom: false },
  );
  const rec = documents.flatMap((d) => d.reconciliation.map((r) => ({ doc: d, r })));
  const recCsv = toCsvPt(
    rec,
    [
      {
        header: "Relatório",
        value: (x) => `${SOURCE_LABEL[x.doc.source] ?? x.doc.source} — ${x.doc.title}`,
      },
      { header: "Campo", value: (x) => x.r.label },
      { header: "Oficial (EUR)", value: (x) => x.r.official, type: "money" },
      { header: "App (EUR)", value: (x) => x.r.app, type: "money" },
      { header: "Diferença (EUR)", value: (x) => x.r.diff, type: "money" },
      {
        header: "Estado",
        value: (x) =>
          x.r.status === "confere"
            ? "confere"
            : x.r.status === "diverge"
              ? "diverge"
              : "sem comparação",
      },
    ],
    { bom: false },
  );
  return `${body}\r\nRelatórios oficiais ${report.year}\r\n${docs}\r\nReconciliação oficial vs. app\r\n${recCsv}`;
}

function taxReportBodyCsv(report: TaxReport): string {
  const gains = toCsvPt(report.capitalGains, [
    { header: "Anexo", value: (r) => r.annex },
    { header: "Código", value: (r) => r.code },
    { header: "País", value: (r) => r.country ?? "" },
    { header: "Ativo", value: (r) => r.assetName },
    { header: "ISIN", value: (r) => r.isin ?? "" },
    {
      header: "Admitido à negociação / OIC aberto",
      value: (r) => (holdingExclusionApplies(r.assetClass) ? "Sim" : "Não"),
    },
    { header: "Data aquisição", value: (r) => r.acquisitionDate, type: "date" },
    { header: "Data realização", value: (r) => r.realizationDate, type: "date" },
    { header: "Quantidade", value: (r) => r.quantity, type: "number" },
    { header: "Valor aquisição (EUR)", value: (r) => r.acquisitionValue, type: "money" },
    { header: "Valor realização (EUR)", value: (r) => r.realizationValue, type: "money" },
    { header: "Despesas e encargos (EUR)", value: (r) => r.expenses, type: "money" },
    { header: "Mais/menos-valia (EUR)", value: (r) => r.gain, type: "money" },
    { header: "Anos de detenção", value: (r) => r.holdingYears, type: "number" },
    { header: "% excluída (art. 43.º/5)", value: (r) => r.excludedPct * 100, type: "percent" },
    { header: "Ganho tributável (EUR)", value: (r) => r.taxableGain, type: "money" },
  ]);
  const divs = toCsvPt(
    report.dividends,
    [
      { header: "Anexo", value: (r) => r.annex },
      { header: "Código", value: (r) => r.code },
      { header: "País", value: (r) => r.country ?? "" },
      { header: "Ativo", value: (r) => r.assetName },
      { header: "Bruto (EUR)", value: (r) => r.gross, type: "money" },
      { header: "Imposto retido (EUR)", value: (r) => r.taxWithheld, type: "money" },
      { header: "Crédito máximo (EUR)", value: (r) => r.creditableTax, type: "money" },
      { header: "Líquido (EUR)", value: (r) => r.net, type: "money" },
    ],
    { bom: false },
  );
  let base = `${gains}\r\nDividendos ${report.year}\r\n${divs}`;
  if (report.unconfirmedDividends.length > 0) {
    const pending = toCsvPt(
      report.unconfirmedDividends,
      [
        { header: "Ativo", value: (r) => r.assetName },
        { header: "Ex-date", value: (r) => r.exDate, type: "date" },
        { header: "Pagamento estimado", value: (r) => r.paymentDate, type: "date" },
        { header: "Bruto estimado (EUR)", value: (r) => r.gross, type: "money" },
      ],
      { bom: false },
    );
    base += `\r\nDividendos por confirmar (fora dos totais)\r\n${pending}`;
  }
  if (report.interest.length === 0) return base;
  const interest = toCsvPt(
    report.interest,
    [
      { header: "Anexo", value: (r) => r.annex },
      { header: "Código", value: (r) => r.code },
      { header: "País", value: (r) => r.country ?? "" },
      { header: "Ativo", value: (r) => r.assetName },
      { header: "Bruto (EUR)", value: (r) => r.gross, type: "money" },
      { header: "Imposto retido (EUR)", value: (r) => r.taxWithheld, type: "money" },
      { header: "Líquido (EUR)", value: (r) => r.net, type: "money" },
    ],
    { bom: false },
  );
  return `${base}\r\nJuros P2P ${report.year}\r\n${interest}`;
}
