/**
 * Variação da carteira num período (cartão principal do Dashboard).
 *
 * Só compõe funções já existentes (`twr`, `twrFlows`, `valuationsFromSnapshots`):
 * não introduz regras financeiras novas. O valor de partida vem sempre de uma
 * fotografia real; sem fotografia anterior ao fim do período, devolve `null`
 * em vez de estimar.
 */

import type { DividendRecord } from "@/lib/dividends";
import {
  baselineFor,
  gainBetween,
  offLedgerFlows,
  periodValuations,
  twr,
  twrFlows,
  valuationsFromSnapshots,
  type PerfTransaction,
} from "@/lib/performance";
import type { DateRange } from "@/lib/dashboard";

export interface SnapshotLike {
  snapshotDate: string;
  scope: string;
  investedAmount: number;
  marketValue: number | null;
}

export interface PeriodChange {
  /** Ganho em EUR no período (já sem aportes/levantamentos). */
  amount: number;
  /** Retorno percentual do período (TWR; no período total, rentabilidade total). */
  pct: number | null;
  /** Data da fotografia de partida; `null` no período total (usa o ledger). */
  baselineDate: string | null;
}

export function periodChange({
  isAll,
  range,
  today,
  currentValue,
  totalResult,
  totalReturnPct,
  snapshots,
  transactions,
  dividends,
}: {
  /** Período "Tudo": usa o resultado total do ledger em vez de fotografias. */
  isAll: boolean;
  range: DateRange;
  today: string;
  currentValue: number;
  totalResult: number;
  totalReturnPct: number | null;
  snapshots: SnapshotLike[];
  transactions: PerfTransaction[];
  dividends: DividendRecord[];
}): PeriodChange | null {
  if (isAll) return { amount: totalResult, pct: totalReturnPct, baselineDate: null };

  const valuations = valuationsFromSnapshots(snapshots, "total");
  // O P2P não tem livro de movimentos: os depósitos vêm do capital das fotografias.
  const p2pCapital = valuations.filter((v) => v.date <= today).at(-1)?.offLedgerCapital;
  const points = periodValuations(valuations, range, {
    date: today,
    value: currentValue,
    ...(p2pCapital != null ? { offLedgerCapital: p2pCapital } : {}),
  });
  const base = points[0];
  if (!base) return null;

  const flows = [
    ...twrFlows(transactions, dividends, today),
    ...offLedgerFlows([...valuations.filter((v) => v.date < today), points[points.length - 1]!]),
  ];
  return {
    amount: gainBetween(points, flows) ?? 0,
    pct: twr(points, flows).totalPct,
    baselineDate: base.date,
  };
}

export interface HeroPoint {
  date: string;
  marketValue: number;
  invested: number;
}

/** Série do gráfico: fotografias diárias do total dentro do período (com a de partida). */
export function heroSeries(
  snapshots: SnapshotLike[],
  range: DateRange,
  today: string,
): HeroPoint[] {
  const total = snapshots
    .filter((s) => s.scope === "total" && s.marketValue != null && Number.isFinite(s.marketValue))
    .sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate));
  const valuations = total.map((s) => ({ date: s.snapshotDate, value: Number(s.marketValue) }));
  const base = baselineFor(valuations, range, today);
  const from = base ? base.date : range.from;
  return total
    .filter((s) => s.snapshotDate >= from)
    .map((s) => ({
      date: s.snapshotDate,
      marketValue: Number(s.marketValue),
      invested: s.investedAmount,
    }));
}
