/**
 * Comparação de ativos em base 100: cada série começa em 100 no seu primeiro
 * fecho do período, para comparar o desempenho relativo independentemente do
 * preço ou da moeda (as variações são na moeda de cada cotação).
 */

export const MAX_COMPARE = 5;

export interface CompareSeriesIn {
  id: string;
  points: readonly { date: string; value: number }[];
}

export type CompareRow = { date: string } & Record<string, number | string>;

export interface CompareSummary {
  id: string;
  /** Variação no período, em %, ou null sem pelo menos dois fechos. */
  change: number | null;
  last: number | null;
  /** Máximo e mínimo em base 100 (amplitude da série). */
  max: number | null;
  min: number | null;
}

export function rebaseToHundred(
  series: readonly CompareSeriesIn[],
  from: string,
): { rows: CompareRow[]; summary: CompareSummary[] } {
  const byDate = new Map<string, CompareRow>();
  const summary: CompareSummary[] = [];
  for (const s of series) {
    const pts = s.points
      .filter((p) => p.date >= from && Number.isFinite(p.value) && p.value > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    const base = pts[0]?.value;
    if (!base || pts.length < 2) {
      summary.push({ id: s.id, change: null, last: null, max: null, min: null });
      continue;
    }
    let max = -Infinity;
    let min = Infinity;
    let last = 100;
    for (const p of pts) {
      const v = (p.value / base) * 100;
      last = v;
      if (v > max) max = v;
      if (v < min) min = v;
      const row = byDate.get(p.date) ?? ({ date: p.date } as CompareRow);
      row[s.id] = v;
      byDate.set(p.date, row);
    }
    summary.push({ id: s.id, change: last - 100, last, max, min });
  }
  const rows = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  return { rows, summary };
}
