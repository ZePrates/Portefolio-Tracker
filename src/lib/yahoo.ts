/** Helpers puros do Yahoo Finance (seguros no cliente). */

/** Converte o ticker guardado (formato Base44) para o símbolo do Yahoo Finance. */
export function toYahooSymbol(ticker: string): string | null {
  const t = ticker.trim().toUpperCase();
  if (!t) return null;
  if (t.endsWith(".US")) return t.slice(0, -3);
  if (t.endsWith(".UK")) return `${t.slice(0, -3)}.L`;
  if (t.endsWith(".NL")) return `${t.slice(0, -3)}.AS`;
  return t;
}

/**
 * Símbolo Yahoo de um ativo: o guardado em `price_source` ("yahoo:VWCE.DE")
 * tem a bolsa e prevalece; só sem ele se converte o ticker ("VWCE" não existe
 * no Yahoo, por isso os ETFs ficavam sem cotação).
 */
export function yahooSymbolFor(asset: {
  ticker?: string | null;
  price_source?: string | null;
}): string | null {
  const src = asset.price_source?.trim();
  if (src?.startsWith("yahoo:") && src.length > 6) return src.slice(6).toUpperCase();
  return asset.ticker ? toYahooSymbol(asset.ticker) : null;
}

/** Resposta do endpoint `v8/finance/chart` (só os campos usados). */
export interface YahooChartJson {
  chart?: {
    result?: Array<{
      meta?: {
        currency?: string;
        exchangeTimezoneName?: string;
        regularMarketPrice?: number;
        /** Hora da última transação (segundos UTC). */
        regularMarketTime?: number;
        longName?: string;
        shortName?: string;
      };
      timestamp?: number[];
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
      events?: { dividends?: Record<string, { amount?: number; date?: number }> };
    }> | null;
  };
}

/**
 * Moeda do Yahoo → moeda principal e fator. As bolsas de Londres, Joanesburgo e
 * Telavive cotam em cêntimos ("GBp", "ZAc", "ILA"). Tem de receber o texto tal
 * como vem: em maiúsculas, "GBp" fica igual a "GBP" e o preço sairia 100× maior.
 */
export function yahooCurrency(raw: string): { currency: string; factor: number } {
  const upper = raw.toUpperCase();
  if (raw === "GBp" || upper === "GBX") return { currency: "GBP", factor: 0.01 };
  if (upper === "ZAC") return { currency: "ZAR", factor: 0.01 };
  if (upper === "ILA") return { currency: "ILS", factor: 0.01 };
  return { currency: upper, factor: 1 };
}

export interface YahooQuote {
  /** Preço na unidade cotada (pode ser em cêntimos: ver `factor`). */
  price: number;
  /** Moeda principal (GBP, nunca GBp). */
  currency: string;
  /** Passa preços e dividendos para a moeda principal (0,01 nas cotações em cêntimos). */
  factor: number;
  name: string;
  dividends: Array<{ date: string; amount: number }>;
  /** Hora da cotação (ISO), se o Yahoo a indicar. */
  quotedAt: string | null;
  /** Último fecho de um dia anterior ao da cotação, na mesma unidade do preço. */
  previousClose: number | null;
}

/** Cotação atual de uma resposta do Yahoo; null sem preço válido ou sem moeda. */
export function parseYahooQuote(json: YahooChartJson, symbol: string): YahooQuote | null {
  const r = json.chart?.result?.[0];
  const meta = r?.meta;
  const price = meta?.regularMarketPrice;
  if (!r || typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;
  // Sem moeda não se adivinha: assumir EUR gravaria um valor errado.
  if (!meta?.currency) return null;

  const at = meta.regularMarketTime;
  const quotedAt =
    typeof at === "number" && Number.isFinite(at) && at > 0
      ? new Date(at * 1000).toISOString()
      : null;
  let previousClose: number | null = null;
  if (quotedAt) {
    const day = quotedAt.slice(0, 10);
    const ts = r.timestamp ?? [];
    const closes = r.indicators?.quote?.[0]?.close ?? [];
    for (let i = ts.length - 1; i >= 0 && previousClose === null; i--) {
      const c = closes[i];
      if (new Date(ts[i]! * 1000).toISOString().slice(0, 10) >= day) continue;
      if (typeof c === "number" && Number.isFinite(c) && c > 0) previousClose = c;
    }
  }
  const dividends = Object.values(r.events?.dividends ?? {})
    .filter((d) => typeof d.amount === "number" && typeof d.date === "number")
    .map((d) => ({
      date: new Date((d.date as number) * 1000).toISOString().slice(0, 10),
      amount: d.amount as number,
    }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  return {
    price,
    ...yahooCurrency(meta.currency),
    name: meta.longName || meta.shortName || symbol,
    dividends,
    quotedAt,
    previousClose,
  };
}

export interface YahooHistory {
  /** Moeda principal: GBp/GBX → GBP, ZAc → ZAR e ILA → ILS, com `factor` 0,01. */
  currency: string;
  factor: number;
  points: Array<{ date: string; value: number }>;
}

/**
 * Fechos diários de uma resposta do Yahoo. A data de cada fecho é a do fuso
 * da bolsa: os pares de câmbio vêm com a hora 23:00 UTC do dia anterior,
 * por isso a data UTC ficaria um dia atrasada. Fechos vazios são ignorados.
 */
export function parseYahooHistory(json: YahooChartJson): YahooHistory | null {
  const r = json.chart?.result?.[0];
  const ts = r?.timestamp ?? [];
  const closes = r?.indicators?.quote?.[0]?.close ?? [];
  if (!r || ts.length === 0) return null;
  const { currency, factor } = yahooCurrency(r.meta?.currency ?? "EUR");
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: r.meta?.exchangeTimezoneName || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC" });
  }
  const byDate = new Map<string, number>();
  ts.forEach((t, i) => {
    const c = closes[i];
    if (typeof c !== "number" || !Number.isFinite(c) || c <= 0) return;
    byDate.set(fmt.format(new Date(t * 1000)), c);
  });
  const points = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ date, value }));
  return points.length > 0 ? { currency, factor, points } : null;
}
