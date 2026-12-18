import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware-external";
import { isValidISODate, todayLisbon } from "@/lib/dates";
import { dbError } from "@/lib/errors";
import { readExposurePages } from "@/lib/exposure-pagination";
import { SP500_SYMBOL } from "@/lib/benchmark";
import { MAX_COMPARE } from "@/lib/compare";
import { storedSeries } from "@/lib/price-history";

export const SP500_ID = "sp500";

export interface CompareSeries {
  id: string;
  currency: string;
  points: Array<{ date: string; value: number }>;
}

type AssetRow = {
  id: string;
  class: string;
  ticker: string | null;
  price_source: string | null;
  metal_type: string | null;
};

/**
 * Fechos dos ativos escolhidos (e, opcionalmente, do S&P 500 em EUR) para a
 * comparação em base 100. Usa os fechos guardados quando cobrem o período e
 * pede ao Yahoo só os que faltam. Um ativo sem dados fica sem série.
 */
export const getComparisonSeries = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z
      .object({
        assetIds: z.array(z.string().uuid()).max(MAX_COMPARE),
        from: z.string().refine(isValidISODate, "Data inválida."),
        sp500: z.boolean().default(false),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<CompareSeries[]> => {
    const today = todayLisbon();
    const { fetchYahooHistory, yahooSymbolFor } = await import("@/lib/yahoo.server");
    const out: CompareSeries[] = [];

    if (data.assetIds.length > 0) {
      const { data: assets, error } = await context.supabase
        .from("assets")
        .select("id, class, ticker, price_source, metal_type")
        .eq("user_id", context.userId)
        .in("id", data.assetIds);
      if (error) throw dbError(error);

      const rows = await readExposurePages((start, end) =>
        context.supabase
          .from("asset_price_history")
          .select("asset_id, price_date, close, currency")
          .eq("user_id", context.userId)
          .in("asset_id", data.assetIds)
          .gte("price_date", data.from)
          .order("asset_id", { ascending: true })
          .order("price_date", { ascending: true })
          .range(start, end),
      );
      const byAsset = new Map<string, typeof rows>();
      for (const r of rows) {
        const list = byAsset.get(r.asset_id) ?? [];
        list.push(r);
        byAsset.set(r.asset_id, list);
      }

      const { metalSymbol } = await import("@/lib/metals.server");
      for (const a of (assets ?? []) as AssetRow[]) {
        if (a.class === "p2p") continue;
        const stored = storedSeries(byAsset.get(a.id) ?? [], data.from, today);
        if (stored) {
          out.push({ id: a.id, ...stored });
          continue;
        }
        const symbol =
          a.class === "metal" ? metalSymbol(a.metal_type, a.ticker) : yahooSymbolFor(a);
        const h = symbol ? await fetchYahooHistory(symbol, data.from, today) : null;
        if (h) {
          out.push({
            id: a.id,
            currency: h.currency,
            points: h.points.map((p) => ({ date: p.date, value: p.value * h.factor })),
          });
        }
      }
    }

    if (data.sp500) {
      const h = await fetchYahooHistory(SP500_SYMBOL, data.from, today);
      if (h) out.push({ id: SP500_ID, currency: h.currency, points: h.points });
    }
    return out;
  });
