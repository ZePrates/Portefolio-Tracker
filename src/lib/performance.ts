/**
 * Fase 7 — Performance e análise histórica.
 *
 * Camada de cálculo PURA e determinística. Não faz chamadas externas,
 * não usa LLM e não inventa histórico: tudo é derivado do ledger real
 * (transações), dos dividendos persistidos e do valor de mercado atual.
 *
 * Reutiliza as fontes de verdade existentes:
 *  - FIFO / realizado: `realized_pl` das vendas (portfolio.functions)
 *  - Dividendos: `isReceived` / `netOf` (dividends.ts)
 *  - Posições e valores: portfolio-types.ts
 */

import {
  type Asset,
  type AssetClass,
  CLASS_LABELS,
  CLASS_ORDER,
  assetCurrentValue,
  assetInvested,
  isOpenPosition,
} from "@/lib/portfolio-types";
import { isReceived, netOf, type DividendRecord } from "@/lib/dividends";
import { inRange, soldCostBasis, todayISO, type DateRange } from "@/lib/dashboard";

/* ------------------------------------------------------------------ */
/* Tipos base                                                          */
/* ------------------------------------------------------------------ */

export interface PerfTransaction {
  asset_id?: string | null;
  type: string; // "buy" | "sell"
  traded_at: string;
  quantity: number;
  price: number;
  fee?: number | null;
  realized_pl?: number | null;
}

/** Valor de mercado da carteira numa data (só de séries reais). */
export interface ValuationPoint {
  date: string;
  value: number;
  /**
   * Capital líquido (depósitos − levantamentos) das classes sem livro de
   * movimentos (P2P) incluído em `value`. Sem ele, um depósito na Scramble
   * contava como ganho da carteira.
   */
  offLedgerCapital?: number;
}

/** Fluxo de capital: positivo = aporte, negativo = levantamento/venda. */
export interface CashFlow {
  date: string;
  amount: number;
}

export type Methodology = "twr" | "mwr" | "simple";

export const METHODOLOGY_LABELS: Record<Methodology, string> = {
  twr: "TWR (Time-Weighted Return)",
  mwr: "MWR / XIRR (Money-Weighted Return)",
  simple: "Retorno simples sobre o capital investido",
};

const EPS = 1e-9;

/* ------------------------------------------------------------------ */
/* Séries a partir do ledger                                           */
/* ------------------------------------------------------------------ */

export interface LedgerSeriesPoint {
  date: string;
  /** Capital líquido aportado até à data (compras + comissões − produto das vendas). */
  netInvested: number;
  /** Custo das unidades ainda detidas (cost basis acumulado). */
  costBasis: number;
  /** Mais/menos-valias realizadas acumuladas. */
  realized: number;
  /** Dividendos líquidos recebidos acumulados. */
  dividends: number;
}

/**
 * Reconstrói a série de capital a partir do ledger real.
 * NÃO estima valor de mercado histórico (não existem snapshots diários).
 */
export function buildLedgerSeries(
  transactions: PerfTransaction[],
  dividends: DividendRecord[],
  today = todayISO(),
): LedgerSeriesPoint[] {
  type Ev = { date: string; net: number; cost: number; realized: number; div: number };
  const events: Ev[] = [];

  for (const t of transactions) {
    const qty = Number(t.quantity) || 0;
    const price = Number(t.price) || 0;
    const fee = Number(t.fee ?? 0) || 0;
    const gross = qty * price;
    if (t.type === "buy") {
      events.push({
        date: t.traded_at.slice(0, 10),
        net: gross + fee,
        cost: gross + fee,
        realized: 0,
        div: 0,
      });
    } else if (t.type === "sell") {
      const realized = Number(t.realized_pl ?? 0) || 0;
      const proceeds = gross - fee;
      // custo das unidades vendidas = produto líquido − resultado realizado
      events.push({
        date: t.traded_at.slice(0, 10),
        net: -proceeds,
        cost: -(proceeds - realized),
        realized,
        div: 0,
      });
    }
  }

  for (const d of dividends) {
    if (!isReceived(d, today)) continue;
    events.push({
      date: (d.payment_date ?? d.paid_at).slice(0, 10),
      net: 0,
      cost: 0,
      realized: 0,
      div: netOf(d),
    });
  }

  events.sort((a, b) => a.date.localeCompare(b.date));

  const out = new Map<string, LedgerSeriesPoint>();
  let net = 0;
  let cost = 0;
  let realized = 0;
  let div = 0;
  for (const e of events) {
    net += e.net;
    cost += e.cost;
    realized += e.realized;
    div += e.div;
    out.set(e.date, { date: e.date, netInvested: net, costBasis: cost, realized, dividends: div });
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Fluxos de capital externos (aportes/levantamentos) a partir do ledger.
 * Compras são entradas de capital, vendas são saídas. Dividendos recebidos
 * não são fluxos externos de capital investido — são rendimento.
 */
export function cashFlowsFromLedger(transactions: PerfTransaction[]): CashFlow[] {
  const map = new Map<string, number>();
  for (const t of transactions) {
    const qty = Number(t.quantity) || 0;
    const price = Number(t.price) || 0;
    const fee = Number(t.fee ?? 0) || 0;
    const date = t.traded_at.slice(0, 10);
    const amount =
      t.type === "buy" ? qty * price + fee : t.type === "sell" ? -(qty * price - fee) : 0;
    if (amount === 0) continue;
    map.set(date, (map.get(date) ?? 0) + amount);
  }
  return [...map.entries()]
    .map(([date, amount]) => ({ date, amount }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Fluxos para o TWR: aportes/levantamentos do ledger e dividendos recebidos
 * como distribuição (saem da carteira em dinheiro). Sem estes, um ETF de
 * distribuição parecia render menos do que um de acumulação.
 */
export function twrFlows(
  transactions: PerfTransaction[],
  dividends: DividendRecord[],
  today = todayISO(),
): CashFlow[] {
  const map = new Map<string, number>();
  for (const f of cashFlowsFromLedger(transactions)) map.set(f.date, f.amount);
  for (const d of dividends) {
    if (!isReceived(d, today)) continue;
    const date = (d.payment_date ?? d.paid_at).slice(0, 10);
    map.set(date, (map.get(date) ?? 0) - netOf(d));
  }
  return [...map.entries()]
    .map(([date, amount]) => ({ date, amount }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Depósitos e levantamentos das classes sem livro de movimentos (P2P),
 * deduzidos da variação do capital investido entre fotografias. A primeira
 * fotografia com capital conta como entrada nesse dia.
 */
export function offLedgerFlows(valuations: ValuationPoint[]): CashFlow[] {
  const out: CashFlow[] = [];
  let prev = 0;
  for (const v of [...valuations].sort((a, b) => a.date.localeCompare(b.date))) {
    if (v.offLedgerCapital == null) continue;
    const amount = v.offLedgerCapital - prev;
    if (Math.abs(amount) > 0.005) out.push({ date: v.date, amount });
    prev = v.offLedgerCapital;
  }
  return out;
}

/** Fotografia de partida: a última antes do período, ou a primeira dentro dele. */
export function baselineFor(
  valuations: ValuationPoint[],
  range: DateRange,
  today: string,
): ValuationPoint | null {
  const before = valuations.filter((v) => v.date < range.from);
  const base =
    before.length > 0 ? before[before.length - 1]! : valuations.find((v) => v.date >= range.from);
  return base && base.date < today ? base : null;
}

/**
 * Valorizações de um período, da fotografia de partida até ao fim. Quando o
 * período chega a hoje, o último ponto é o valor atual (e não a fotografia de
 * hoje, que pode ser de antes da última cotação). Vazio sem fotografia de
 * partida. Dashboard e Desempenho usam esta mesma janela.
 */
export function periodValuations(
  valuations: ValuationPoint[],
  range: DateRange,
  live: ValuationPoint,
): ValuationPoint[] {
  const base = baselineFor(valuations, range, live.date);
  if (!base || base.date > range.to) return [];
  const inside = valuations.filter(
    (v) => v.date >= base.date && v.date <= range.to && v.date < live.date,
  );
  return range.to >= live.date ? [...inside, live] : inside;
}

/** Ganho em EUR entre a primeira e a última valorização, sem os fluxos do meio. */
export function gainBetween(points: ValuationPoint[], flows: CashFlow[]): number | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || first === last) return null;
  const net = flows
    .filter((f) => f.date > first.date && f.date <= last.date)
    .reduce((s, f) => s + f.amount, 0);
  return last.value - first.value - net;
}

/* ------------------------------------------------------------------ */
/* TWR — Time-Weighted Return                                          */
/* ------------------------------------------------------------------ */

export interface PeriodReturn {
  from: string;
  to: string;
  /** Retorno do sub-período, em fração (0.1 = +10%). */
  r: number;
}

export interface TwrResult {
  /** Retorno total encadeado, em % (null quando não calculável). */
  totalPct: number | null;
  periods: PeriodReturn[];
  /** Razão pela qual não foi possível calcular. */
  unavailable: string | null;
  methodology: Methodology;
}

/**
 * TWR: encadeia retornos de sub-períodos entre valorizações consecutivas,
 * neutralizando o efeito de aportes/levantamentos.
 *
 *   r_i = (V_fim − F_i) / V_inicio − 1        (fluxos assumidos no fim do sub-período)
 *
 * Requer pelo menos duas valorizações reais. Nunca estima valorizações.
 */
export function twr(valuations: ValuationPoint[], flows: CashFlow[] = []): TwrResult {
  const vs = [...valuations]
    .filter((v) => Number.isFinite(v.value))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (vs.length < 2) {
    return {
      totalPct: null,
      periods: [],
      unavailable: "Histórico de valorizações insuficiente (mínimo 2 observações).",
      methodology: "twr",
    };
  }

  const periods: PeriodReturn[] = [];
  let chained = 1;
  for (let i = 1; i < vs.length; i++) {
    const prev = vs[i - 1]!;
    const cur = vs[i]!;
    if (prev.value <= EPS) {
      // Sub-período sem capital inicial: ignorado (não distorce a série).
      continue;
    }
    const f = flows
      .filter((x) => x.date > prev.date && x.date <= cur.date)
      .reduce((s, x) => s + x.amount, 0);
    const r = (cur.value - f) / prev.value - 1;
    periods.push({ from: prev.date, to: cur.date, r });
    chained *= 1 + r;
  }

  if (periods.length === 0) {
    return {
      totalPct: null,
      periods: [],
      unavailable: "Sem sub-períodos com capital inicial positivo.",
      methodology: "twr",
    };
  }

  return { totalPct: (chained - 1) * 100, periods, unavailable: null, methodology: "twr" };
}

/* ------------------------------------------------------------------ */
/* XIRR / MWR — Money-Weighted Return                                  */
/* ------------------------------------------------------------------ */

function yearFraction(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return (b - a) / (365 * 24 * 3600 * 1000);
}

function npv(rate: number, flows: CashFlow[], base: string): number {
  return flows.reduce((s, f) => s + f.amount / Math.pow(1 + rate, yearFraction(base, f.date)), 0);
}

export interface XirrResult {
  /** Taxa anualizada em % (null quando não calculável). */
  annualizedPct: number | null;
  unavailable: string | null;
  methodology: Methodology;
}

/**
 * XIRR sobre fluxos com sinal: aportes negativos para o investidor
 * (saída de dinheiro), valor final e rendimentos positivos.
 * Bissecção robusta (sem depender de derivadas mal condicionadas).
 */
export function xirr(flows: CashFlow[]): XirrResult {
  const rows = [...flows]
    .filter((f) => Number.isFinite(f.amount) && f.amount !== 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (rows.length < 2) {
    return {
      annualizedPct: null,
      unavailable: "Fluxos de caixa insuficientes.",
      methodology: "mwr",
    };
  }
  const hasPos = rows.some((f) => f.amount > 0);
  const hasNeg = rows.some((f) => f.amount < 0);
  if (!hasPos || !hasNeg) {
    return {
      annualizedPct: null,
      unavailable: "Fluxos sem sinais opostos — taxa não determinável.",
      methodology: "mwr",
    };
  }

  const base = rows[0]!.date;
  if (yearFraction(base, rows[rows.length - 1]!.date) < 1 / 365) {
    return { annualizedPct: null, unavailable: "Período demasiado curto.", methodology: "mwr" };
  }

  let lo = -0.9999;
  let hi = 10;
  let fLo = npv(lo, rows, base);
  let fHi = npv(hi, rows, base);
  if (fLo * fHi > 0) {
    return { annualizedPct: null, unavailable: "Não foi possível convergir.", methodology: "mwr" };
  }
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid, rows, base);
    if (Math.abs(fMid) < 1e-9)
      return { annualizedPct: mid * 100, unavailable: null, methodology: "mwr" };
    if (fLo * fMid < 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  void fHi;
  return { annualizedPct: ((lo + hi) / 2) * 100, unavailable: null, methodology: "mwr" };
}

/**
 * Fluxos prontos para XIRR a partir do ledger + dividendos + valor atual.
 * Convenção do investidor: compras negativas, vendas/dividendos positivos,
 * valor de mercado atual como fluxo final positivo.
 */
export function xirrFlows(
  transactions: PerfTransaction[],
  dividends: DividendRecord[],
  currentValue: number,
  today = todayISO(),
): CashFlow[] {
  const flows: CashFlow[] = cashFlowsFromLedger(transactions).map((f) => ({
    date: f.date,
    amount: -f.amount,
  }));
  for (const d of dividends) {
    if (!isReceived(d, today)) continue;
    flows.push({ date: (d.payment_date ?? d.paid_at).slice(0, 10), amount: netOf(d) });
  }
  if (currentValue > 0) flows.push({ date: today, amount: currentValue });
  return flows.sort((a, b) => a.date.localeCompare(b.date));
}

/* ------------------------------------------------------------------ */
/* Drawdown                                                            */
/* ------------------------------------------------------------------ */

export interface DrawdownResult {
  /** Máximo drawdown histórico em % (valor negativo ou 0). */
  maxPct: number | null;
  maxFrom: string | null;
  maxTo: string | null;
  /** Drawdown atual face ao pico histórico, em %. */
  currentPct: number | null;
  peak: number | null;
  unavailable: string | null;
}

/**
 * Índice de rentabilidade (base 100): encadeia os retornos do TWR, por isso só
 * se move com o mercado. A queda máxima mede-se aqui: no valor da carteira, um
 * aporte durante a queda esconde parte dela e uma venda parece uma queda.
 */
export function returnIndex(valuations: ValuationPoint[], flows: CashFlow[]): ValuationPoint[] {
  const { periods } = twr(valuations, [...flows, ...offLedgerFlows(valuations)]);
  const first = periods[0];
  if (!first) return [];
  const out: ValuationPoint[] = [{ date: first.from, value: 100 }];
  let index = 100;
  for (const p of periods) {
    index *= 1 + p.r;
    out.push({ date: p.to, value: index });
  }
  return out;
}

/**
 * Drawdown sobre uma série real de valores (peak-to-trough):
 *   dd_t = V_t / max(V_0..V_t) − 1
 */
export function drawdown(series: ValuationPoint[]): DrawdownResult {
  const vs = [...series]
    .filter((p) => Number.isFinite(p.value))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (vs.length < 2) {
    return {
      maxPct: null,
      maxFrom: null,
      maxTo: null,
      currentPct: null,
      peak: null,
      unavailable: "Série histórica insuficiente (mínimo 2 observações).",
    };
  }

  let peak = vs[0]!.value;
  let peakDate = vs[0]!.date;
  let maxPct = 0;
  let maxFrom: string | null = null;
  let maxTo: string | null = null;

  for (const p of vs) {
    if (p.value > peak) {
      peak = p.value;
      peakDate = p.date;
    }
    if (peak > EPS) {
      const dd = (p.value / peak - 1) * 100;
      if (dd < maxPct) {
        maxPct = dd;
        maxFrom = peakDate;
        maxTo = p.date;
      }
    }
  }

  const last = vs[vs.length - 1]!.value;
  return {
    maxPct,
    maxFrom,
    maxTo,
    currentPct: peak > EPS ? (last / peak - 1) * 100 : null,
    peak,
    unavailable: null,
  };
}

/* ------------------------------------------------------------------ */
/* Contribuição por ativo e por classe                                 */
/* ------------------------------------------------------------------ */

export interface AssetContribution {
  assetId: string | null;
  name: string;
  class: AssetClass | null;
  /** Valorização latente das unidades ainda detidas. */
  appreciation: number;
  /** Mais/menos-valias realizadas no período. */
  realized: number;
  /** Dividendos líquidos recebidos no período. */
  dividends: number;
  total: number;
}

/**
 * Contribuição de cada ativo para o resultado, separando valorização,
 * realização (vendas, via FIFO já persistido) e dividendos.
 * Realizado e dividendos são filtrados pelo período; a valorização latente
 * é sempre a posição atual (não existe histórico de preços por data).
 */
export function contributionByAsset(
  assets: Asset[],
  transactions: PerfTransaction[],
  dividends: DividendRecord[],
  range: DateRange,
  today = todayISO(),
): AssetContribution[] {
  const map = new Map<string, AssetContribution>();
  const keyOf = (id: string | null, name: string) => id ?? `name:${name}`;

  const ensure = (id: string | null, name: string, cls: AssetClass | null) => {
    const key = keyOf(id, name);
    const cur =
      map.get(key) ??
      ({
        assetId: id,
        name,
        class: cls,
        appreciation: 0,
        realized: 0,
        dividends: 0,
        total: 0,
      } satisfies AssetContribution);
    if (cls && !cur.class) cur.class = cls;
    map.set(key, cur);
    return cur;
  };

  const byId = new Map(assets.map((a) => [a.id, a]));

  for (const a of assets) {
    const row = ensure(a.id, a.name, a.class);
    if (isOpenPosition(a)) row.appreciation += assetCurrentValue(a) - assetInvested(a);
  }

  for (const t of transactions) {
    if (t.type !== "sell" || !inRange(t.traded_at, range)) continue;
    const a = t.asset_id ? byId.get(t.asset_id) : undefined;
    const row = ensure(t.asset_id ?? null, a?.name ?? "Posição encerrada", a?.class ?? null);
    row.realized += Number(t.realized_pl ?? 0) || 0;
  }

  for (const d of dividends) {
    if (!isReceived(d, today)) continue;
    const date = (d.payment_date ?? d.paid_at).slice(0, 10);
    if (!inRange(date, range)) continue;
    const a = d.asset_id ? byId.get(d.asset_id) : undefined;
    const row = ensure(d.asset_id, a?.name ?? d.asset_name, a?.class ?? null);
    row.dividends += netOf(d);
  }

  return [...map.values()]
    .map((r) => ({ ...r, total: r.appreciation + r.realized + r.dividends }))
    .filter((r) => Math.abs(r.total) > 1e-6)
    .sort((a, b) => b.total - a.total);
}

export interface ClassPerformance {
  class: AssetClass;
  label: string;
  value: number;
  invested: number;
  unrealized: number;
  realized: number;
  dividends: number;
  totalResult: number;
  /** (resultado total) / capital investido, em % (null se sem base). */
  returnPct: number | null;
  count: number;
}

export function performanceByClass(
  assets: Asset[],
  dividends: DividendRecord[],
  range: DateRange,
  today = todayISO(),
  /**
   * Livro de movimentos: dá o realizado dentro do período e o custo do que foi
   * vendido. Sem ele, usa-se o realizado desde o início e a base não inclui o
   * custo das vendas (as posições fechadas ficam com investido = 0).
   */
  transactions?: PerfTransaction[],
): ClassPerformance[] {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const divByClass = new Map<AssetClass, number>();
  for (const d of dividends) {
    if (!isReceived(d, today)) continue;
    const date = (d.payment_date ?? d.paid_at).slice(0, 10);
    if (!inRange(date, range)) continue;
    const a = d.asset_id ? byId.get(d.asset_id) : undefined;
    if (!a) continue;
    divByClass.set(a.class, (divByClass.get(a.class) ?? 0) + netOf(d));
  }

  return CLASS_ORDER.map((c) => {
    const rows = assets.filter((a) => a.class === c);
    const value = rows.reduce((s, a) => s + assetCurrentValue(a), 0);
    const invested = rows.reduce((s, a) => s + assetInvested(a), 0);
    const sales = transactions?.filter(
      (t) => t.type === "sell" && t.asset_id && byId.get(t.asset_id)?.class === c,
    );
    const realized = sales
      ? sales
          .filter((t) => inRange(t.traded_at, range))
          .reduce((s, t) => s + (Number(t.realized_pl ?? 0) || 0), 0)
      : rows.reduce((s, a) => s + (Number(a.realized_pl) || 0), 0);
    const divs = divByClass.get(c) ?? 0;
    const unrealized = value - invested;
    const closedCost = sales
      ? soldCostBasis(sales)
      : rows
          .filter((a) => !isOpenPosition(a))
          .reduce((s, a) => s + (Number(a.invested_amount) || 0), 0);
    const basis = invested + closedCost;
    const totalResult = unrealized + realized + divs;
    return {
      class: c,
      label: CLASS_LABELS[c],
      value,
      invested,
      unrealized,
      realized,
      dividends: divs,
      totalResult,
      returnPct: basis > 0 ? (totalResult / basis) * 100 : null,
      count: rows.length,
    };
  }).filter((r) => r.count > 0);
}

/* ------------------------------------------------------------------ */
/* TWR / XIRR por classe                                               */
/* ------------------------------------------------------------------ */

export interface ClassReturns {
  class: AssetClass;
  /** TWR acumulado no período, em %, a partir das fotografias da classe. */
  twr: TwrResult;
  /** XIRR anualizado desde o início, em %. */
  mwr: XirrResult;
}

/** Classes sem fluxos no ledger de transações (o P2P usa o extrato próprio). */
const NO_LEDGER_CLASSES = new Set<AssetClass>(["p2p"]);

/**
 * TWR e XIRR por classe, com as mesmas funções da carteira total, mas só com
 * as transações, dividendos e fotografias (scope "class:<classe>") da classe.
 * Para classes sem ledger, ambos ficam indisponíveis: sem fluxos, os aportes
 * contariam como rendimento.
 */
export function returnsByClass(
  assets: Asset[],
  transactions: PerfTransaction[],
  dividends: DividendRecord[],
  snapshots: Array<{ snapshotDate: string; scope: string; marketValue: number | null }>,
  range: DateRange,
  today = todayISO(),
): ClassReturns[] {
  const classOf = new Map(assets.map((a) => [a.id, a.class]));
  return CLASS_ORDER.filter((c) => assets.some((a) => a.class === c)).map((c) => {
    if (NO_LEDGER_CLASSES.has(c)) {
      const reason = "Sem movimentos no ledger de transações.";
      return {
        class: c,
        twr: { totalPct: null, periods: [], unavailable: reason, methodology: "twr" },
        mwr: { annualizedPct: null, unavailable: reason, methodology: "mwr" },
      };
    }
    const tx = transactions.filter((t) => t.asset_id && classOf.get(t.asset_id) === c);
    const divs = dividends.filter((d) => d.asset_id && classOf.get(d.asset_id) === c);
    const value = assets
      .filter((a) => a.class === c && isOpenPosition(a))
      .reduce((s, a) => s + assetCurrentValue(a), 0);
    // Fotografias anteriores à primeira transação da classe não são explicáveis
    // pelo ledger (ex.: reconstruções com posições entretanto apagadas) e, sem
    // fluxos que as liguem, a entrada do primeiro aporte parecia uma queda de ~100%.
    const firstFlow = tx.reduce<string | null>((m, t) => {
      const d = t.traded_at.slice(0, 10);
      return m == null || d < m ? d : m;
    }, null);
    const valuations = valuationsFromSnapshots(snapshots, `class:${c}`).filter(
      (v) => firstFlow == null || v.date >= firstFlow,
    );
    return {
      class: c,
      twr: twr(
        periodValuations(valuations, range, { date: today, value }),
        twrFlows(tx, divs, today),
      ),
      mwr: xirr(xirrFlows(tx, divs, value, today)),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Resultado consolidado do período                                    */
/* ------------------------------------------------------------------ */

export interface PeriodPerformance {
  range: DateRange;
  /** Valorização latente atual (posições abertas), desde a compra. */
  unrealized: number;
  /** Realizado dentro do período. */
  realized: number;
  /** Dividendos líquidos recebidos dentro do período. */
  dividends: number;
  /**
   * Resultado em EUR do período: variação do valor sem aportes nem
   * levantamentos, com os dividendos (igual à variação do Dashboard). Num
   * período que cobre todo o histórico, ou sem fotografia de partida, é a soma
   * latente + realizado + dividendos.
   */
  absolute: number;
  /** Retorno simples: resultado / capital investido de base. */
  simplePct: number | null;
  basis: number;
  twr: TwrResult;
  mwr: XirrResult;
}

/**
 * Resultado do período. O retorno percentual "simples" é declarado
 * explicitamente como tal; TWR/MWR são calculados quando houver dados.
 */
export function periodPerformance(
  assets: Asset[],
  transactions: PerfTransaction[],
  dividends: DividendRecord[],
  range: DateRange,
  valuations: ValuationPoint[] = [],
  today = todayISO(),
): PeriodPerformance {
  const open = assets.filter(isOpenPosition);
  const currentValue = open.reduce((s, a) => s + assetCurrentValue(a), 0);
  const costBasis = open.reduce((s, a) => s + assetInvested(a), 0);

  const unrealized = currentValue - costBasis;
  const realized = transactions
    .filter((t) => t.type === "sell" && inRange(t.traded_at, range))
    .reduce((s, t) => s + (Number(t.realized_pl ?? 0) || 0), 0);
  const divs = dividends
    .filter(
      (d) => isReceived(d, today) && inRange((d.payment_date ?? d.paid_at).slice(0, 10), range),
    )
    .reduce((s, d) => s + netOf(d), 0);

  // Custo das unidades vendidas vem do ledger (ver dashboard.soldCostBasis).
  const basis = costBasis + soldCostBasis(transactions);

  // P2P: o valor está na carteira, mas os depósitos não estão no livro de
  // movimentos; vêm do capital investido das fotografias.
  const offLedger = open.filter((a) => NO_LEDGER_CLASSES.has(a.class));
  const offLedgerValue = offLedger.reduce((s, a) => s + assetCurrentValue(a), 0);
  const known = valuations.some((v) => v.offLedgerCapital != null);
  const live: ValuationPoint = {
    date: today,
    value: currentValue,
    ...(known ? { offLedgerCapital: offLedger.reduce((s, a) => s + assetInvested(a), 0) } : {}),
  };
  const capital = offLedgerFlows([...valuations.filter((v) => v.date < today), live]);
  const flows = [...twrFlows(transactions, dividends, today), ...capital];

  const window = periodValuations(valuations, range, live);
  // Nada antes do período: o resultado é o de sempre, contado desde a primeira compra.
  const coversAll =
    transactions.every((t) => t.traded_at.slice(0, 10) >= range.from) &&
    valuations.every((v) => v.date >= range.from);
  const lifetime = unrealized + realized + divs;
  const absolute = coversAll ? lifetime : (gainBetween(window, flows) ?? lifetime);

  return {
    range,
    unrealized,
    realized,
    dividends: divs,
    absolute,
    simplePct: basis > 0 ? (absolute / basis) * 100 : null,
    basis,
    twr: twr(window, flows),
    // Sem o capital do P2P conhecido, o seu valor fica de fora: contaria todo como ganho.
    mwr: xirr([
      ...xirrFlows(
        transactions,
        dividends,
        known ? currentValue : currentValue - offLedgerValue,
        today,
      ),
      ...capital.map((f) => ({ date: f.date, amount: -f.amount })),
    ]),
  };
}

/**
 * Valorizações reais (fotografias) de um âmbito, para TWR e drawdown. Na
 * carteira total leva também o capital investido no P2P em cada dia (ver
 * `ValuationPoint.offLedgerCapital`).
 */
export function valuationsFromSnapshots(
  snapshots: Array<{
    snapshotDate: string;
    scope: string;
    marketValue: number | null;
    investedAmount?: number | null;
  }>,
  scope = "total",
): ValuationPoint[] {
  const capital = new Map<string, number>();
  if (scope === "total") {
    for (const s of snapshots) {
      if (!s.scope.startsWith("class:") || s.investedAmount == null) continue;
      if (!NO_LEDGER_CLASSES.has(s.scope.slice(6) as AssetClass)) continue;
      capital.set(s.snapshotDate, (capital.get(s.snapshotDate) ?? 0) + Number(s.investedAmount));
    }
  }
  return snapshots
    .filter((s) => s.scope === scope && s.marketValue != null && Number.isFinite(s.marketValue))
    .map((s) => ({
      date: s.snapshotDate,
      value: Number(s.marketValue),
      ...(capital.size > 0 ? { offLedgerCapital: capital.get(s.snapshotDate) ?? 0 } : {}),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export interface SnapshotPoint {
  date: string;
  invested: number;
  marketValue: number | null;
  unrealized: number | null;
}

/**
 * Converte o histórico de fotografias de um âmbito (ex.: "total" ou
 * "class:etf") numa série pronta para gráfico, com o lucro não realizado
 * já calculado ponto a ponto. Pontos sem valor de mercado registado
 * (market_value null) ficam com unrealized null — nunca 0, para não
 * sugerir "sem lucro" quando na verdade é "sem dado".
 */
export function buildSnapshotSeries(
  snapshots: Array<{
    snapshotDate: string;
    scope: string;
    investedAmount: number;
    marketValue: number | null;
  }>,
  scope: string,
): SnapshotPoint[] {
  return snapshots
    .filter((s) => s.scope === scope)
    .sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate))
    .map((s) => ({
      date: s.snapshotDate,
      invested: s.investedAmount,
      marketValue: s.marketValue,
      unrealized: s.marketValue == null ? null : s.marketValue - s.investedAmount,
    }));
}

export interface CapitalPoint {
  date: string;
  invested: number;
  dividends: number;
  /** Valor de mercado (investido + lucro não realizado); null sem fotografia nesse dia. */
  value: number | null;
}

/**
 * Evolução do capital: capital investido (ledger e depósitos P2P das
 * fotografias) e dividendos do ledger, com o valor
 * de mercado das fotografias reais (e o valor de hoje no fim). Nas datas sem
 * fotografia o valor fica null — nunca é estimado.
 */
export function capitalEvolution(
  series: LedgerSeriesPoint[],
  valuations: ValuationPoint[],
  currentValue: number,
  today = todayISO(),
): CapitalPoint[] {
  const dates = new Set<string>();
  for (const p of series) if (p.date <= today) dates.add(p.date);
  for (const v of valuations) if (v.date <= today) dates.add(v.date);
  if (dates.size === 0) return [];
  dates.add(today);
  const byValue = new Map(valuations.map((v) => [v.date, v.value]));
  byValue.set(today, currentValue);
  const capital = new Map(valuations.map((v) => [v.date, v.offLedgerCapital]));
  let offLedger = 0;

  const out: CapitalPoint[] = [];
  let i = 0;
  let last: LedgerSeriesPoint | null = null;
  for (const date of [...dates].sort()) {
    while (i < series.length && series[i]!.date <= date) last = series[i++]!;
    offLedger = capital.get(date) ?? offLedger;
    out.push({
      date,
      invested: (last?.netInvested ?? 0) + offLedger,
      dividends: last?.dividends ?? 0,
      value: byValue.get(date) ?? null,
    });
  }
  return out;
}

export type ClassStackPoint = { date: string } & Partial<Record<AssetClass, number>>;

/**
 * Valor de mercado de cada classe por dia, a partir das fotografias
 * "class:<classe>", para um gráfico de área empilhada. Antes da primeira
 * fotografia de uma classe ela vale 0 (ainda não existia). Um dia em que
 * falte a fotografia de uma classe já existente é omitido — nunca se estima.
 */
export function classStackSeries(
  snapshots: Array<{ snapshotDate: string; scope: string; marketValue: number | null }>,
  range?: { from: string; to: string },
): { points: ClassStackPoint[]; classes: AssetClass[] } {
  const byDate = new Map<string, Map<AssetClass, number>>();
  const firstDate = new Map<AssetClass, string>();
  for (const s of snapshots) {
    if (!s.scope.startsWith("class:")) continue;
    const cls = s.scope.slice(6) as AssetClass;
    if (!CLASS_ORDER.includes(cls)) continue;
    if (s.marketValue == null || !Number.isFinite(s.marketValue)) continue;
    const day = byDate.get(s.snapshotDate) ?? new Map<AssetClass, number>();
    day.set(cls, Number(s.marketValue));
    byDate.set(s.snapshotDate, day);
    const f = firstDate.get(cls);
    if (!f || s.snapshotDate < f) firstDate.set(cls, s.snapshotDate);
  }
  const classes = CLASS_ORDER.filter((c) => firstDate.has(c));
  const points: ClassStackPoint[] = [];
  for (const date of [...byDate.keys()].sort()) {
    if (range && (date < range.from || date > range.to)) continue;
    const day = byDate.get(date)!;
    const point: ClassStackPoint = { date };
    let complete = true;
    for (const c of classes) {
      const v = day.get(c);
      if (v !== undefined) point[c] = v;
      else if (date < firstDate.get(c)!) point[c] = 0;
      else complete = false;
    }
    if (complete) points.push(point);
  }
  // Classes que valem 0 em todo o período não aparecem na legenda.
  const shown = classes.filter((c) => points.some((p) => (p[c] ?? 0) > 0));
  return { points, classes: shown };
}
