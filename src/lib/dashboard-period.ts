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
import type { DateRange, PeriodKey } from "@/lib/dashboard";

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

/**
 * Período com que o painel abre. «Ano» em janeiro tem poucos dias para mostrar,
 * por isso nesse mês abre nos últimos 12 meses.
 */
export function initialPeriod(today: string): PeriodKey {
  return today.slice(5, 7) === "01" ? "1y" : "ytd";
}

/**
 * Série do gráfico: fotografias diárias do total dentro do período (com a de
 * partida). `live` é o valor de agora: entra como ponto de hoje e substitui a
 * fotografia do próprio dia, para a linha acabar no valor mostrado em grande.
 */
export function heroSeries(
  snapshots: SnapshotLike[],
  range: DateRange,
  today: string,
  live?: { marketValue: number; invested: number },
): HeroPoint[] {
  const total = snapshots
    .filter((s) => s.scope === "total" && s.marketValue != null && Number.isFinite(s.marketValue))
    .sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate));
  const valuations = total.map((s) => ({ date: s.snapshotDate, value: Number(s.marketValue) }));
  const base = baselineFor(valuations, range, today);
  const from = base ? base.date : range.from;
  const points = total
    .filter((s) => s.snapshotDate >= from)
    .map((s) => ({
      date: s.snapshotDate,
      marketValue: Number(s.marketValue),
      invested: s.investedAmount,
    }));
  // Sem fotografias não há de onde vir: um ponto sozinho não é um histórico.
  if (!live || points.length === 0) return points;
  return [...points.filter((p) => p.date < today), { date: today, ...live }];
}
