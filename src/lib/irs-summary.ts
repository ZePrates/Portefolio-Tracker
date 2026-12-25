/**
 * Apoio à passagem do resumo fiscal para a declaração — lógica pura, só
 * apresentação: não altera nenhum valor do relatório (tax-report.ts).
 */

import type { Annex, TaxReport } from "@/lib/tax-report";
import { formatCsvCell } from "@/lib/csv";

/**
 * Ano fiscal aberto por omissão. A declaração entrega-se de 1 de abril a 30 de
 * junho do ano seguinte (art. 60.º, n.º 1, do CIRS): até lá interessa o ano
 * que acabou; a partir de julho, o que está a decorrer.
 */
export function defaultTaxYear(today: string): number {
  const year = Number(today.slice(0, 4));
  return today.slice(5, 7) <= "06" ? year - 1 : year;
}

export interface IncomeEntry {
  annex: Annex;
  code: string;
  country: string | null;
  gross: number;
  taxWithheld: number;
  /** Ativos que entram na linha. */
  assets: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Dividendos e juros somados por anexo, código e país: uma linha por cada combinação. */
export function incomeEntries(report: Pick<TaxReport, "dividends" | "interest">): IncomeEntry[] {
  const map = new Map<string, IncomeEntry>();
  for (const l of [...report.dividends, ...report.interest]) {
    const key = `${l.annex}|${l.code}|${l.country ?? ""}`;
    const cur = map.get(key) ?? {
      annex: l.annex,
      code: l.code,
      country: l.country,
      gross: 0,
      taxWithheld: 0,
      assets: [],
    };
    cur.gross = round2(cur.gross + l.gross);
    cur.taxWithheld = round2(cur.taxWithheld + l.taxWithheld);
    cur.assets.push(l.assetName);
    map.set(key, cur);
  }
  return [...map.values()].sort(
    (a, b) => b.annex.localeCompare(a.annex) || a.code.localeCompare(b.code) || b.gross - a.gross,
  );
}

const regionNames = new Intl.DisplayNames(["pt-PT"], { type: "region", fallback: "code" });

/** "US" → "Estados Unidos (US)". */
export function countryWithCode(iso2: string | null): string {
  if (!iso2) return "país por confirmar";
  if (!/^[A-Z]{2}$/.test(iso2)) return iso2;
  const name = regionNames.of(iso2);
  return name && name !== iso2 ? `${name} (${iso2})` : iso2;
}

/** Valor para colar num formulário: "1234,56" (sem milhares nem símbolo). */
export function plainAmount(value: number): string {
  return formatCsvCell(value, "money");
}

/** Texto separado por tabulações, para colar numa folha de cálculo. */
export function toTsv(rows: ReadonlyArray<ReadonlyArray<string>>): string {
  return rows.map((r) => r.map((c) => c.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
}
