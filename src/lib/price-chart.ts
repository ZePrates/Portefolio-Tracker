/**
 * Gráfico de preço de uma posição: lógica pura (intervalos, marcadores das
 * compras/vendas e ex-dates, variação no período). Os fechos vêm do Yahoo na
 * moeda da cotação; os marcadores só entram quando estão na mesma moeda, para
 * nunca misturar EUR com USD no mesmo eixo.
 */

export const PRICE_RANGES = ["1M", "6M", "1A", "5A", "Máx", "Posição"] as const;
export type PriceRange = (typeof PRICE_RANGES)[number];

/** Anos mostrados em "Máx" (o Yahoo devolve até onde houver histórico). */
const MAX_YEARS = 15;

function shiftDate(iso: string, months: number): string {
  const [y = 1970, m = 1, d = 1] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1 + months, 1));
  // Fixa o dia ao último do mês quando não existe (31 mar − 1 mês → 28/29 fev).
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(d, lastDay));
  return date.toISOString().slice(0, 10);
}

/**
 * Primeiro dia (YYYY-MM-DD) do intervalo que acaba em `today`. "Posição"
 * começa um mês antes da primeira compra, para se verem todas as compras;
 * sem compras conhecidas, equivale a 1A.
 */
export function rangeStart(range: PriceRange, today: string, firstTrade?: string | null): string {
  switch (range) {
    case "Posição": {
      const day = firstTrade?.slice(0, 10);
      return day && /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= today
        ? shiftDate(day, -1)
        : shiftDate(today, -12);
    }
    case "1M":
      return shiftDate(today, -1);
    case "6M":
      return shiftDate(today, -6);
    case "1A":
      return shiftDate(today, -12);
    case "5A":
      return shiftDate(today, -60);
    case "Máx":
      return shiftDate(today, -12 * MAX_YEARS);
  }
}

/** Intervalos curtos mostram dia e mês no eixo; os longos, mês e ano. */
export function isShortRange(range: PriceRange, from?: string, today?: string): boolean {
  if (range === "Posição" && from && today) return from >= shiftDate(today, -6);
  return range === "1M" || range === "6M";
}

/** Data (YYYY-MM-DD) da primeira compra, ou null. */
export function firstBuyDate(
  trades: readonly { type: string; traded_at: string }[],
): string | null {
  let first: string | null = null;
  for (const t of trades) {
    if (t.type !== "buy") continue;
    const day = t.traded_at.slice(0, 10);
    if (!first || day < first) first = day;
  }
  return first;
}

export interface PricePointIn {
  date: string;
  value: number;
}

export interface TradeIn {
  type: string;
  traded_at: string;
  quantity: number;
  price_native: number | null;
  native_currency: string;
}

export interface TradeMarker {
  type: "buy" | "sell";
  quantity: number;
  price: number;
}

export interface PriceChartRow {
  date: string;
  price: number;
  /** Preço de compra/venda nesse dia (para o ponto no gráfico). */
  buy?: number;
  sell?: number;
  trades?: TradeMarker[];
  /** Ex-date de dividendo neste dia (o ponto fica sobre o fecho). */
  exDividend?: number;
}

export interface PriceChartData {
  rows: PriceChartRow[];
  first: number;
  last: number;
  changePct: number;
  min: number;
  max: number;
  /** Preço médio de compra na moeda da cotação, ou null se a moeda não bate. */
  averagePrice: number | null;
  buys: number;
  sells: number;
  exDates: number;
  /** Compras e vendas anteriores ao início do gráfico (não aparecem). */
  tradesBefore: number;
}

/**
 * Índice do primeiro fecho em `date` ou depois (compras ao fim de semana caem
 * no dia útil seguinte). Devolve -1 se a data é posterior ao último fecho.
 */
function snapIndex(dates: readonly string[], date: string): number {
  let lo = 0;
  let hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((dates[mid] ?? "") < date) lo = mid + 1;
    else hi = mid;
  }
  return lo < dates.length ? lo : -1;
}

export function buildPriceChart(input: {
  points: readonly PricePointIn[];
  currency: string;
  trades?: readonly TradeIn[];
  exDates?: readonly string[];
  averagePrice?: number | null;
  averageCurrency?: string | null;
}): PriceChartData | null {
  const points = input.points.filter((p) => Number.isFinite(p.value) && p.value > 0);
  if (points.length < 2) return null;
  const currency = input.currency.toUpperCase();
  const rows: PriceChartRow[] = points.map((p) => ({ date: p.date, price: p.value }));
  const dates = rows.map((r) => r.date);
  const first = points[0]!.date;

  let buys = 0;
  let sells = 0;
  let tradesBefore = 0;
  for (const t of input.trades ?? []) {
    if (t.type !== "buy" && t.type !== "sell") continue;
    const price = Number(t.price_native);
    if (!Number.isFinite(price) || price <= 0) continue;
    if ((t.native_currency ?? "").toUpperCase() !== currency) continue;
    const day = t.traded_at.slice(0, 10);
    if (day < first) {
      tradesBefore++;
      continue;
    }
    const i = snapIndex(dates, day);
    if (i < 0) continue;
    const row = rows[i]!;
    const marker: TradeMarker = { type: t.type, quantity: Number(t.quantity), price };
    row.trades = [...(row.trades ?? []), marker];
    if (t.type === "buy") {
      row.buy = price;
      buys++;
    } else {
      row.sell = price;
      sells++;
    }
  }

  let exCount = 0;
  for (const ex of new Set(input.exDates ?? [])) {
    const day = ex.slice(0, 10);
    if (day < first) continue;
    const i = snapIndex(dates, day);
    const row = rows[i];
    if (!row || row.exDividend !== undefined) continue;
    row.exDividend = row.price;
    exCount++;
  }

  const prices = rows.map((r) => r.price);
  const firstPrice = prices[0]!;
  const lastPrice = prices[prices.length - 1]!;
  const avg = Number(input.averagePrice);
  const averagePrice =
    Number.isFinite(avg) && avg > 0 && (input.averageCurrency ?? "").toUpperCase() === currency
      ? avg
      : null;

  return {
    rows,
    first: firstPrice,
    last: lastPrice,
    changePct: (lastPrice / firstPrice - 1) * 100,
    min: Math.min(...prices),
    max: Math.max(...prices),
    averagePrice,
    buys,
    sells,
    exDates: exCount,
    tradesBefore,
  };
}
