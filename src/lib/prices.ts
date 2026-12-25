/**
 * Lógica pura de preços — determinística, sem rede e sem LLM.
 * Toda a informação financeira vem de APIs estruturadas (ver yahoo.server.ts).
 */

import { mapWithConcurrency } from "@/lib/http";
export const TROY_OUNCE_GRAMS = 31.1034768;

export type MetalUnit = "troy_ounce" | "gram" | "kilogram";

export interface Quote {
  /** Preço na moeda nativa, já normalizado para a unidade interna. */
  price: number;
  currency: string;
  source: string;
  /** Unidade original devolvida pela fonte (apenas metais). */
  unit?: MetalUnit;
  /** Yield anual estimado em % (apenas títulos com dividendos). */
  annualYield?: number | null;
  /** Frequência de dividendos inferida dos pagamentos recentes ("Mensal", "Trimestral", …). */
  dividendFrequency?: string | null;
  /** Hora da cotação na fonte (ISO). */
  quotedAt?: string | null;
  /** Fecho anterior na mesma fonte e unidade, para detetar cotações absurdas. */
  previousClose?: number | null;
}

/**
 * Um preço 3× acima ou abaixo do fecho anterior da própria fonte é erro da
 * cotação, não mercado. Os desdobramentos não caem aqui: o Yahoo ajusta os
 * fechos antigos ao novo número de ações.
 */
export const MAX_QUOTE_JUMP = 3;
/** A partir daqui a cotação está parada (mais do que um fim de semana com feriados). */
export const STALLED_QUOTE_DAYS = 7;

export interface PriceablePosition {
  id: string;
  name: string;
  class: string;
  quantity: number | null;
  current_price: number | null;
  current_price_native: number | null;
  native_currency: string | null;
}

export interface PricePatch {
  current_price: number;
  current_price_native: number;
  native_currency: string;
  current_value: number;
  price_source: string;
  price_updated_at: string;
  fx_rate: number;
  fx_updated_at: string;
  /** Presente apenas quando a fonte devolveu dividendos. */
  annual_yield?: number;
  /** Presente apenas quando a cadência foi inferida; nunca apaga o valor anterior. */
  dividend_frequency?: string;
}

export type PlanResult = { ok: true; patch: PricePatch } | { ok: false; error: string };

export function isValidPrice(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

export function isValidCurrency(v: unknown): v is string {
  return typeof v === "string" && /^[A-Z]{3}$/.test(v);
}

/** Converte um preço por onça troy / kg para preço por grama. */
export function toPricePerGram(price: number, unit: MetalUnit): number {
  if (!isValidPrice(price)) throw new Error("Preço inválido.");
  if (unit === "gram") return price;
  if (unit === "kilogram") return price / 1000;
  return price / TROY_OUNCE_GRAMS;
}

/** Valor da posição na moeda nativa. */
function positionValueNative(quantity: number, priceNative: number): number {
  return Math.max(0, quantity) * priceNative;
}

/** Valor da posição em EUR = quantidade × preço nativo × taxa de câmbio. */
export function positionValueEUR(quantity: number, priceNative: number, fxRate: number): number {
  return positionValueNative(quantity, priceNative) * fxRate;
}

/**
 * Decide a atualização de um ativo. Devolve erro (sem patch) sempre que os dados
 * da API forem inválidos — nunca destrói o último preço válido.
 */
export function planPriceUpdate(
  asset: PriceablePosition,
  quote: Quote | null,
  fxRate: number | null,
  now: Date = new Date(),
): PlanResult {
  if (!quote) return { ok: false, error: "Sem cotação da fonte." };
  if (!isValidPrice(quote.price))
    return { ok: false, error: "Preço inválido devolvido pela fonte." };
  if (!isValidCurrency(quote.currency))
    return { ok: false, error: "Moeda inválida devolvida pela fonte." };
  if (!isValidPrice(fxRate))
    return { ok: false, error: `Sem taxa de câmbio ${quote.currency}→EUR.` };

  if (isValidPrice(quote.previousClose)) {
    const jump = quote.price / quote.previousClose;
    if (jump > MAX_QUOTE_JUMP || jump < 1 / MAX_QUOTE_JUMP)
      return {
        ok: false,
        error: "Cotação anómala face ao fecho anterior; mantive o último preço.",
      };
  }

  const quantity = Number(asset.quantity ?? 0);
  if (quantity < 0) return { ok: false, error: "Quantidade negativa." };

  const iso = now.toISOString();
  // Título suspenso ou retirado da bolsa: o Yahoo repete o último preço. Fica com
  // a data dessa cotação, para os avisos de preço desatualizado o apanharem.
  const quotedMs = quote.quotedAt ? Date.parse(quote.quotedAt) : Number.NaN;
  const stalled = now.getTime() - quotedMs > STALLED_QUOTE_DAYS * 86_400_000;
  const priceEur = quote.price * fxRate;
  const patch: PricePatch = {
    current_price: priceEur,
    current_price_native: quote.price,
    native_currency: quote.currency,
    current_value: positionValueEUR(quantity, quote.price, fxRate),
    price_source: quote.source,
    price_updated_at: stalled ? new Date(quotedMs).toISOString() : iso,
    fx_rate: fxRate,
    fx_updated_at: iso,
  };
  if (quote.annualYield != null && Number.isFinite(quote.annualYield) && quote.annualYield > 0) {
    patch.annual_yield = quote.annualYield;
  }
  if (quote.dividendFrequency) patch.dividend_frequency = quote.dividendFrequency;
  return { ok: true, patch };
}

export interface UpdateOutcome {
  id: string;
  name: string;
  ok: boolean;
  error?: string;
  source?: string;
}

/**
 * Percorre todos os ativos com um fornecedor de cotações injetável, com no
 * máximo `concurrency` pedidos em simultâneo (antes: um a um, em série).
 * Um erro num ativo nunca interrompe os restantes; a ordem dos resultados mantém-se.
 */
export async function runPriceUpdate(
  assets: PriceablePosition[],
  getQuote: (asset: PriceablePosition) => Promise<Quote | null>,
  getRate: (currency: string) => Promise<number | null>,
  save: (asset: PriceablePosition, patch: PricePatch) => Promise<void>,
  now: Date = new Date(),
  concurrency = 4,
): Promise<{ updated: number; failed: UpdateOutcome[]; results: UpdateOutcome[] }> {
  const results = await mapWithConcurrency(
    assets,
    concurrency,
    async (asset): Promise<UpdateOutcome> => {
      try {
        const quote = await getQuote(asset);
        const rate = quote ? await getRate(quote.currency) : null;
        const plan = planPriceUpdate(asset, quote, rate, now);
        if (!plan.ok) return { id: asset.id, name: asset.name, ok: false, error: plan.error };
        await save(asset, plan.patch);
        return { id: asset.id, name: asset.name, ok: true, source: plan.patch.price_source };
      } catch (e) {
        return {
          id: asset.id,
          name: asset.name,
          ok: false,
          error: e instanceof Error ? e.message : "Erro desconhecido.",
        };
      }
    },
  );
  const failed = results.filter((r) => !r.ok);
  return { updated: results.length - failed.length, failed, results };
}
