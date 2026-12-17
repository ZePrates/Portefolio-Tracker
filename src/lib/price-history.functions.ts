import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware-external";
import { todayLisbon } from "@/lib/dates";
import { readExposurePages } from "@/lib/exposure-pagination";
import { addDays, HISTORY_DAYS, priceTrends, type PriceTrend } from "@/lib/price-history";

/**
 * Completa os fechos diários guardados (chamado uma vez ao abrir a app).
 * Best-effort: sem rede, as tendências usam os fechos já guardados.
 */
export const syncPriceHistoryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { syncPriceHistory } = await import("@/lib/price-history.server");
    return syncPriceHistory(
      context.supabase as unknown as import("@/lib/prices.server").PricesDb,
      context.userId,
    );
  });

/**
 * Tendência de cada ativo (minigráfico e variações 1D/1S/1M/1A), calculada
 * no servidor a partir dos fechos guardados: o browser recebe só o resumo.
 */
export const getPriceTrends = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Record<string, PriceTrend>> => {
    const from = addDays(todayLisbon(), -HISTORY_DAYS);
    // Milhares de linhas: a API devolve no máximo 1000 por pedido.
    const rows = await readExposurePages((start, end) =>
      context.supabase
        .from("asset_price_history")
        .select("asset_id, price_date, close, currency")
        .eq("user_id", context.userId)
        .gte("price_date", from)
        .order("asset_id", { ascending: true })
        .order("price_date", { ascending: true })
        .range(start, end),
    );
    return priceTrends(rows);
  });
