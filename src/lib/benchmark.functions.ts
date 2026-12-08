import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware-external";
import { isValidISODate, todayLisbon } from "@/lib/dates";
import { SP500_SYMBOL, type PricePoint } from "@/lib/benchmark";

/**
 * Fechos diários do S&P 500 em EUR (`SP500_SYMBOL`) desde `from` até hoje.
 * Devolve null se o Yahoo falhar ou a moeda não for EUR: o cartão volta ao
 * retorno fixo em vez de mostrar valores errados.
 */
export const getSp500Prices = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ from: z.string().refine(isValidISODate, "Data inválida.") }).parse(input),
  )
  .handler(async ({ data }): Promise<PricePoint[] | null> => {
    const { fetchYahooHistory } = await import("@/lib/yahoo.server");
    const h = await fetchYahooHistory(SP500_SYMBOL, data.from, todayLisbon());
    if (!h || h.currency !== "EUR") return null;
    return h.points;
  });
