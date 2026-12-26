/** Acesso ao Yahoo Finance (dados estruturados, sem scraping de HTML e sem LLM). */

import { fetchWithTimeout } from "@/lib/http";
import {
  parseYahooHistory,
  parseYahooQuote,
  type YahooChartJson,
  type YahooHistory,
  type YahooQuote,
} from "@/lib/yahoo";

export { toYahooSymbol, yahooSymbolFor } from "@/lib/yahoo";
export type { YahooQuote } from "@/lib/yahoo";

export async function fetchYahoo(symbol: string, range = "1d"): Promise<YahooQuote | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol,
  )}?interval=1d&range=${range}&events=div`;
  try {
    const res = await fetchWithTimeout(url, {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
    });
    if (!res.ok) return null;
    return parseYahooQuote((await res.json()) as YahooChartJson, symbol);
  } catch {
    return null;
  }
}

/** Preço na moeda principal (as cotações em cêntimos vêm com `factor` 0,01). */
export function normalize(quote: YahooQuote): { price: number; currency: string; factor: number } {
  return { price: quote.price * quote.factor, currency: quote.currency, factor: quote.factor };
}

export async function getRateToEUR(
  currency: string,
  cache: Map<string, number | null>,
): Promise<number | null> {
  const cur = currency.toUpperCase();
  if (cur === "EUR") return 1;
  if (cache.has(cur)) return cache.get(cur) ?? null;
  const q = await fetchYahoo(`${cur}EUR=X`);
  const rate = q ? q.price : null;
  cache.set(cur, rate);
  return rate;
}

/**
 * Taxa de câmbio real na data indicada (fecho diário do par <MOEDA>EUR=X).
 * Se não houver dado para a data, devolve null — nunca inventa valores.
 */
export async function getRateOnDate(
  currency: string,
  date: string,
  cache: Map<string, number | null>,
): Promise<number | null> {
  const cur = currency.toUpperCase();
  if (cur === "EUR") return 1;
  const key = `${cur}@${date}`;
  if (cache.has(key)) return cache.get(key) ?? null;

  // Usa-se de propósito a última barra, mesmo quando já é a do dia seguinte: nos pares
  // de câmbio o Yahoo põe em cada barra diária um valor quase igual ao fecho da véspera.
  // Conferido com câmbios publicados: 08/05/2025 fechou a 0,8905 e esta leitura deu 0,8909.
  const start = Math.floor(new Date(`${date}T00:00:00Z`).getTime() / 1000) - 7 * 86400;
  const end = Math.floor(new Date(`${date}T00:00:00Z`).getTime() / 1000) + 86400;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    `${cur}EUR=X`,
  )}?interval=1d&period1=${start}&period2=${end}`;
  let rate: number | null = null;
  try {
    const res = await fetchWithTimeout(url, {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
    });
    if (res.ok) {
      const json = (await res.json()) as {
        chart?: {
          result?: Array<{
            timestamp?: number[];
            indicators?: { quote?: Array<{ close?: Array<number | null> }> };
          }>;
        };
      };
      const closes = json.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? [];
      for (let i = closes.length - 1; i >= 0; i -= 1) {
        const c = closes[i];
        if (typeof c === "number" && Number.isFinite(c) && c > 0) {
          rate = c;
          break;
        }
      }
    }
  } catch {
    rate = null;
  }
  cache.set(key, rate);
  return rate;
}

/** Fechos diários de um símbolo entre duas datas (YYYY-MM-DD, inclusive). */
export async function fetchYahooHistory(
  symbol: string,
  from: string,
  to: string,
): Promise<YahooHistory | null> {
  const p1 = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000) - 10 * 86400;
  const p2 = Math.floor(Date.parse(`${to}T00:00:00Z`) / 1000) + 2 * 86400;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol,
  )}?interval=1d&period1=${p1}&period2=${p2}`;
  try {
    const res = await fetchWithTimeout(url, {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
    });
    if (!res.ok) return null;
    return parseYahooHistory((await res.json()) as YahooChartJson);
  } catch {
    return null;
  }
}
