import type { PricesDb } from "@/lib/prices.server";
import { todayLisbon } from "@/lib/dates";
import { addDays, syncFrom } from "@/lib/price-history";

/** Pedidos ao Yahoo em simultâneo (evita ser limitado). */
const CONCURRENCY = 6;

export interface PriceHistorySyncResult {
  assets: number;
  rows: number;
  failed: string[];
}

/**
 * Guarda os fechos diários em falta de cada posição aberta (títulos e metais)
 * em `asset_price_history`. Filtra sempre por `user_id`, para poder correr com
 * o cliente de administração (tarefa diária). Um ativo que falhe não trava os
 * outros; nunca apaga fechos.
 */
export async function syncPriceHistory(
  db: PricesDb,
  userId: string,
): Promise<PriceHistorySyncResult> {
  const { fetchYahooHistory, yahooSymbolFor } = await import("@/lib/yahoo.server");
  const { metalSymbol } = await import("@/lib/metals.server");
  const today = todayLisbon();

  const { data: assets, error } = await db
    .from("assets")
    .select("id, name, class, ticker, price_source, metal_type")
    .eq("user_id", userId)
    .neq("status", "closed")
    .neq("class", "p2p");
  if (error) throw new Error(error.message);

  const targets = (assets ?? [])
    .map((a) => ({
      id: a.id,
      name: a.name,
      symbol: a.class === "metal" ? metalSymbol(a.metal_type, a.ticker) : yahooSymbolFor(a),
    }))
    .filter((a): a is { id: string; name: string; symbol: string } => !!a.symbol);
  if (targets.length === 0) return { assets: 0, rows: 0, failed: [] };

  // Último fecho guardado por ativo, nos últimos 10 dias (mais antigo = histórico completo).
  const { data: recent, error: recentError } = await db
    .from("asset_price_history")
    .select("asset_id, price_date")
    .eq("user_id", userId)
    .gte("price_date", addDays(today, -10));
  if (recentError) throw new Error(recentError.message);
  const lastDate = new Map<string, string>();
  for (const r of recent ?? []) {
    const prev = lastDate.get(r.asset_id);
    if (!prev || r.price_date > prev) lastDate.set(r.asset_id, r.price_date);
  }

  const jobs = targets
    .map((t) => ({ ...t, from: syncFrom(lastDate.get(t.id) ?? null, today) }))
    .filter((t): t is typeof t & { from: string } => t.from !== null);

  const result: PriceHistorySyncResult = { assets: 0, rows: 0, failed: [] };
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++]!;
      try {
        const h = await fetchYahooHistory(job.symbol, job.from, today);
        if (!h) {
          result.failed.push(job.name);
          continue;
        }
        const rows = h.points
          .filter((p) => p.date >= job.from && p.date <= today)
          .map((p) => ({
            user_id: userId,
            asset_id: job.id,
            price_date: p.date,
            close: p.value * h.factor,
            currency: h.currency,
          }));
        if (rows.length === 0) continue;
        const { error: upsertError } = await db
          .from("asset_price_history")
          .upsert(rows, { onConflict: "asset_id,price_date" });
        if (upsertError) throw new Error(upsertError.message);
        result.assets += 1;
        result.rows += rows.length;
      } catch {
        result.failed.push(job.name);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
  return result;
}
