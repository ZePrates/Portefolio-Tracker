import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware-external";
import { isValidISODate, todayLisbon } from "@/lib/dates";
import { dbError } from "@/lib/errors";
import { addDays, HISTORY_DAYS, storedSeries } from "@/lib/price-history";

export interface AssetPriceHistory {
  symbol: string;
  /** Moeda da cotação (GBp já convertido em GBP). */
  currency: string;
  points: Array<{ date: string; value: number }>;
  /** Ex-dates dos dividendos deste ativo (YYYY-MM-DD). */
  exDates: string[];
  /** Metais: cotação spot por onça, não o preço por grama da posição. */
  spot: boolean;
  /** Moeda original da cotação (antes de converter para EUR). */
  quoteCurrency: string;
  /** true quando os fechos foram convertidos para EUR pelo câmbio diário. */
  converted: boolean;
  /** De onde vieram os fechos: guardados na base de dados ou pedidos ao Yahoo. */
  source: "stored" | "yahoo";
}

type AssetRow = {
  class: string;
  ticker: string | null;
  price_source: string | null;
  metal_type: string | null;
  native_currency: string | null;
};

/**
 * Fechos diários de um ativo desde `from` até hoje, na moeda da cotação.
 * Devolve null quando o ativo não tem símbolo no Yahoo (P2P, preço manual)
 * ou o Yahoo falha: o modal simplesmente não mostra o gráfico.
 */
export const getAssetPriceHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z
      .object({
        assetId: z.string().uuid(),
        from: z.string().refine(isValidISODate, "Data inválida."),
        /**
         * auto: EUR quando a cotação não está na moeda das compras (ex.: ETF
         * cotado em USD comprado em EUR); native: moeda da cotação; EUR: sempre euros.
         */
        currency: z.enum(["auto", "native", "EUR"]).default("auto"),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<AssetPriceHistory | null> => {
    const { data: row, error } = await context.supabase
      .from("assets")
      .select("class, ticker, price_source, metal_type, native_currency")
      .eq("id", data.assetId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw dbError(error);
    const asset = row as AssetRow | null;
    if (!asset || asset.class === "p2p") return null;

    const { fetchYahooHistory, yahooSymbolFor } = await import("@/lib/yahoo.server");
    let symbol: string | null;
    let spot = false;
    if (asset.class === "metal") {
      const { metalSymbol } = await import("@/lib/metals.server");
      symbol = metalSymbol(asset.metal_type, asset.ticker);
      spot = true;
    } else {
      symbol = yahooSymbolFor(asset);
    }
    if (!symbol) return null;

    const today = todayLisbon();
    // Primeiro os fechos guardados (abre logo e não depende do Yahoo); só os
    // intervalos mais longos do que o guardado, ou fechos desatualizados, vão ao Yahoo.
    let quoteCurrency: string;
    let points: Array<{ date: string; value: number }>;
    let source: "stored" | "yahoo" = "yahoo";
    const stored =
      data.from >= addDays(today, -HISTORY_DAYS)
        ? await context.supabase
            .from("asset_price_history")
            .select("price_date, close, currency")
            .eq("asset_id", data.assetId)
            .eq("user_id", context.userId)
            .gte("price_date", data.from)
            .order("price_date", { ascending: true })
        : null;
    if (stored?.error) throw dbError(stored.error);
    const fromStore = stored?.data ? storedSeries(stored.data, data.from, today) : null;
    if (fromStore) {
      quoteCurrency = fromStore.currency;
      points = fromStore.points;
      source = "stored";
    } else {
      const history = await fetchYahooHistory(symbol, data.from, today);
      if (!history) return null;
      quoteCurrency = history.currency;
      points = history.points
        .filter((p) => p.date >= data.from)
        .map((p) => ({ date: p.date, value: p.value * history.factor }));
    }

    let toEur = data.currency === "EUR" && quoteCurrency !== "EUR";
    if (data.currency === "auto" && quoteCurrency !== "EUR" && !spot) {
      const { data: txs, error: txError } = await context.supabase
        .from("transactions")
        .select("native_currency")
        .eq("asset_id", data.assetId)
        .eq("user_id", context.userId);
      if (txError) throw dbError(txError);
      const currencies = new Set(
        [
          asset.native_currency,
          ...((txs ?? []) as Array<{ native_currency: string | null }>).map(
            (t) => t.native_currency,
          ),
        ]
          .filter((c): c is string => !!c)
          .map((c) => c.toUpperCase()),
      );
      toEur = [...currencies].some((c) => c !== quoteCurrency);
    }
    let converted = false;
    if (toEur) {
      const fx = await fetchYahooHistory(`${quoteCurrency}EUR=X`, data.from, today);
      if (fx) {
        const { convertSeries } = await import("@/lib/price-chart");
        points = convertSeries(points, fx.points);
        converted = true;
      }
    }

    const { data: divs, error: divError } = await context.supabase
      .from("dividends")
      .select("ex_date")
      .eq("asset_id", data.assetId)
      .eq("user_id", context.userId)
      .gte("ex_date", data.from)
      .not("ex_date", "is", null);
    if (divError) throw dbError(divError);

    return {
      symbol,
      currency: converted ? "EUR" : quoteCurrency,
      quoteCurrency,
      converted,
      source,
      points,
      exDates: ((divs ?? []) as Array<{ ex_date: string | null }>)
        .map((d) => d.ex_date)
        .filter((d): d is string => !!d),
      spot,
    };
  });
