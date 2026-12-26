/**
 * Fechos diários guardados (`asset_price_history`): lógica pura da janela a
 * sincronizar e das tendências mostradas nas tabelas e no mapa de calor.
 * As variações são na moeda da cotação (o movimento de mercado do ativo).
 */

/** Dias de histórico guardados na primeira sincronização (cobre 1A e folga). */
export const HISTORY_DAYS = 400;
/** Dias revistos em cada sincronização (fechos corrigidos pelo Yahoo, feriados). */
export const RESYNC_DAYS = 5;
/** Fechos no minigráfico (~1 mês de sessões). */
export const SPARK_POINTS = 22;

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addMonths(iso: string, months: number): string {
  const [y = 1970, m = 1, d = 1] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(d, lastDay));
  return date.toISOString().slice(0, 10);
}

/**
 * Data a partir da qual pedir fechos ao Yahoo para um ativo, ou null se já
 * tem o fecho de hoje. Sem fecho recente (ativo novo ou lacuna), volta a
 * pedir o histórico completo; o upsert torna a repetição inofensiva.
 */
export function syncFrom(lastDate: string | null, today: string): string | null {
  if (lastDate && lastDate >= today) return null;
  if (!lastDate || lastDate < addDays(today, -10)) return addDays(today, -HISTORY_DAYS);
  return addDays(lastDate, -RESYNC_DAYS);
}

export interface PriceTrend {
  assetId: string;
  currency: string;
  lastDate: string;
  last: number;
  /** Últimos fechos (até SPARK_POINTS), do mais antigo para o mais recente. */
  spark: number[];
  /** Variações em % (null sem histórico suficiente). */
  change1d: number | null;
  change1w: number | null;
  change1m: number | null;
  change1y: number | null;
}

/** Último fecho com data ≤ `target`, numa lista ordenada por data. */
function closeOnOrBefore(
  rows: readonly { date: string; close: number }[],
  target: string,
): number | null {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid]!.date <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 ? rows[lo - 1]!.close : null;
}

const pct = (last: number, base: number | null) =>
  base != null && base > 0 ? (last / base - 1) * 100 : null;

/**
 * Tendência de um ativo a partir dos seus fechos. 1D compara com o fecho
 * anterior; 1S, 1M e 1A com o último fecho até essa data antes do último dia.
 * Só conta a moeda do último fecho (se o símbolo mudou de bolsa, o histórico
 * noutra moeda é ignorado).
 */
export function priceTrend(
  assetId: string,
  input: readonly { date: string; close: number; currency: string }[],
): PriceTrend | null {
  const sorted = [...input]
    .filter((r) => Number.isFinite(r.close) && r.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const lastRow = sorted.at(-1);
  if (!lastRow) return null;
  const rows = sorted.filter((r) => r.currency === lastRow.currency);
  const last = lastRow.close;
  const prev = rows.length >= 2 ? rows[rows.length - 2]!.close : null;
  const earlier = rows.slice(0, -1);
  return {
    assetId,
    currency: lastRow.currency,
    lastDate: lastRow.date,
    last,
    spark: rows.slice(-SPARK_POINTS).map((r) => r.close),
    change1d: pct(last, prev),
    change1w: pct(last, closeOnOrBefore(earlier, addDays(lastRow.date, -7))),
    change1m: pct(last, closeOnOrBefore(earlier, addMonths(lastRow.date, -1))),
    change1y: pct(last, closeOnOrBefore(earlier, addMonths(lastRow.date, -12))),
  };
}

/** Agrupa os fechos por ativo e calcula a tendência de cada um. */
export function priceTrends(
  rows: readonly {
    asset_id: string;
    price_date: string;
    close: number | string;
    currency: string;
  }[],
): Record<string, PriceTrend> {
  const byAsset = new Map<string, { date: string; close: number; currency: string }[]>();
  for (const r of rows) {
    const list = byAsset.get(r.asset_id) ?? [];
    list.push({ date: r.price_date, close: Number(r.close), currency: r.currency });
    byAsset.set(r.asset_id, list);
  }
  const out: Record<string, PriceTrend> = {};
  for (const [id, list] of byAsset) {
    const t = priceTrend(id, list);
    if (t) out[id] = t;
  }
  return out;
}

/** Um pico isolado mede pelo menos isto e tantas vezes o movimento diário típico. */
const SPIKE_MIN = 0.04;
const SPIKE_TIMES_TYPICAL = 8;
/** O fecho seguinte volta a menos disto do anterior ao pico. */
const SPIKE_NET_MAX = 0.02;
const SPIKE_MIN_RETURNS = 40;

/**
 * Fechos suspeitos: um salto de um só dia, desfeito no seguinte, muito acima do
 * que o ativo costuma mexer (mediana das variações diárias, que o próprio pico
 * não altera). Só assinala. O limite é alto de propósito: quedas do mercado
 * inteiro revertidas no dia seguinte chegaram a 6–7 vezes o típico em ETFs e
 * não são erro; o fecho errado que motivou a regra passava de 9.
 */
export function isolatedSpikes(
  input: readonly { date: string; close: number }[],
): { date: string; changePct: number }[] {
  const rows = [...input]
    .filter((r) => Number.isFinite(r.close) && r.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const returns = rows.slice(1).map((r, i) => r.close / rows[i]!.close - 1);
  if (returns.length < SPIKE_MIN_RETURNS) return [];
  const sizes = returns.map(Math.abs).sort((a, b) => a - b);
  const typical = sizes[Math.floor(sizes.length / 2)]!;
  const limit = Math.max(SPIKE_MIN, SPIKE_TIMES_TYPICAL * typical);
  const out: { date: string; changePct: number }[] = [];
  for (let i = 0; i + 1 < returns.length; i++) {
    const up = returns[i]!;
    const back = returns[i + 1]!;
    if (up * back >= 0 || Math.min(Math.abs(up), Math.abs(back)) < limit) continue;
    if (Math.abs(rows[i + 2]!.close / rows[i]!.close - 1) > SPIKE_NET_MAX) continue;
    out.push({ date: rows[i + 1]!.date, changePct: up * 100 });
  }
  return out;
}

export type HeatPeriod = "1D" | "1S" | "1M";

/** Variação que satura a cor do mapa de calor em cada período. */
export const HEAT_SCALE: Record<HeatPeriod, number> = { "1D": 3, "1S": 6, "1M": 10 };

export interface HeatTile {
  id: string;
  name: string;
  label: string;
  assetClass: string;
  /** Valor atual em EUR (área do retângulo). */
  value: number;
  /** Peso na carteira mostrada, em %. */
  weight: number;
  change: number | null;
  /** Intensidade da cor, de −1 (queda máxima) a 1 (subida máxima). */
  intensity: number;
}

/**
 * Retângulos do mapa de calor: área = valor atual da posição, cor = variação
 * no período. Ativos sem cotação (P2P, sem histórico) ficam de fora e são
 * contados em `missing`; o peso é sobre os que aparecem.
 */
export function heatmapTiles(
  positions: readonly {
    id: string;
    name: string;
    ticker: string | null;
    assetClass: string;
    value: number;
  }[],
  trends: Record<string, PriceTrend>,
  period: HeatPeriod,
): { tiles: HeatTile[]; missing: number } {
  const pick = (t: PriceTrend) =>
    period === "1D" ? t.change1d : period === "1S" ? t.change1w : t.change1m;
  const scale = HEAT_SCALE[period];
  const shown = positions.filter((p) => p.value > 0 && trends[p.id]);
  const total = shown.reduce((s, p) => s + p.value, 0);
  const tiles = shown
    .map((p) => {
      const change = pick(trends[p.id]!);
      return {
        id: p.id,
        name: p.name,
        label: p.ticker?.split(".")[0] || p.name,
        assetClass: p.assetClass,
        value: p.value,
        weight: total > 0 ? (p.value / total) * 100 : 0,
        change,
        intensity: change == null ? 0 : Math.max(-1, Math.min(1, change / scale)),
      };
    })
    .sort((a, b) => b.value - a.value);
  return { tiles, missing: positions.filter((p) => p.value > 0).length - shown.length };
}

/** Folga no início do intervalo (fins de semana e feriados sem fecho). */
const COVER_START_DAYS = 7;
/** Idade máxima do último fecho guardado para o considerar atualizado. */
const COVER_END_DAYS = 5;

/**
 * Fechos guardados de um ativo desde `from`, se cobrirem o intervalo pedido:
 * o primeiro até 7 dias depois de `from` e o último com no máximo 5 dias.
 * Caso contrário devolve null e o gráfico pede o histórico ao Yahoo
 * (intervalos mais longos do que o guardado, ou fechos desatualizados).
 */
export function storedSeries(
  rows: readonly { price_date: string; close: number | string; currency: string }[],
  from: string,
  today: string,
): { currency: string; points: { date: string; value: number }[] } | null {
  const sorted = rows
    .map((r) => ({ date: r.price_date, value: Number(r.close), currency: r.currency }))
    .filter((r) => r.date >= from && Number.isFinite(r.value) && r.value > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const last = sorted.at(-1);
  const first = sorted[0];
  if (!first || !last || sorted.length < 2) return null;
  if (first.date > addDays(from, COVER_START_DAYS)) return null;
  if (last.date < addDays(today, -COVER_END_DAYS)) return null;
  // Uma mudança de moeda (símbolo trocado de bolsa) obriga a pedir tudo de novo.
  if (sorted.some((r) => r.currency !== last.currency)) return null;
  return { currency: last.currency, points: sorted.map(({ date, value }) => ({ date, value })) };
}
