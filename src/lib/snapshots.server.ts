import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/external-types";
import { addDaysISO } from "@/lib/dates";
import {
  snapshotAtClose,
  type CloseAsset,
  type DatedValue,
  type PriceHistory,
  type RebuildRow,
} from "@/lib/history-rebuild";
import { buybackDiscountOf } from "@/lib/metals";

type Db = { from: SupabaseClient<Database>["from"] };

/** Dias para trás em que se aceita o último fecho (fins de semana e feriados). */
const CLOSE_LOOKBACK_DAYS = 10;

/**
 * Linhas da fotografia de um dia já passado, com os fechos guardados em
 * `asset_price_history` e o câmbio desse dia. Filtra por `user_id`: corre com o
 * cliente de administração na tarefa diária. Só lê; quem chama grava.
 */
export async function closeSnapshotRows(
  db: Db,
  userId: string,
  date: string,
): Promise<RebuildRow[]> {
  const [assetsRes, txRes, dedRes, p2pRes, closesRes] = await Promise.all([
    db
      .from("assets")
      .select(
        "id, class, name, ticker, quantity, invested_amount, current_value, current_price, buyback_discount, status",
      )
      .eq("user_id", userId),
    db
      .from("transactions")
      .select("asset_id, type, traded_at, quantity, total, realized_pl")
      .eq("user_id", userId)
      .lte("traded_at", date),
    db
      .from("asset_expenses")
      .select("asset_id, incurred_at, grams_deducted")
      .eq("user_id", userId)
      .gt("grams_deducted", 0)
      .lte("incurred_at", date),
    db
      .from("p2p_cash_movements")
      .select("asset_id, occurred_on, type, amount")
      .eq("user_id", userId)
      .lte("occurred_on", date),
    db
      .from("asset_price_history")
      .select("asset_id, price_date, close, currency")
      .eq("user_id", userId)
      .gte("price_date", addDaysISO(date, -CLOSE_LOOKBACK_DAYS))
      .lte("price_date", date)
      .order("price_date", { ascending: true }),
  ]);
  for (const r of [assetsRes, txRes, dedRes, p2pRes, closesRes]) {
    if (r.error) throw new Error(r.error.message);
  }

  const closes = new Map<string, PriceHistory>();
  for (const r of closesRes.data ?? []) {
    const h = closes.get(r.asset_id);
    const point = { date: r.price_date, value: Number(r.close) };
    // Se o símbolo mudou de bolsa, conta só a moeda mais recente.
    if (h && h.currency === r.currency) h.points.push(point);
    else closes.set(r.asset_id, { currency: r.currency, factor: 1, points: [point] });
  }

  const fx = new Map<string, DatedValue[]>();
  const currencies = [...new Set([...closes.values()].map((h) => h.currency.toUpperCase()))].filter(
    (c) => c !== "EUR",
  );
  const { fetchYahooHistory } = await import("@/lib/yahoo.server");
  await Promise.all(
    currencies.map(async (c) => {
      const h = await fetchYahooHistory(`${c}EUR=X`, date, date);
      if (h) fx.set(c, h.points);
    }),
  );

  const assets: CloseAsset[] = (assetsRes.data ?? []).map((a) => {
    const open = a.status !== "closed";
    return {
      id: a.id,
      class: a.class,
      name: a.ticker || a.name,
      symbol: null,
      buybackDiscount: a.class === "metal" ? buybackDiscountOf(a.buyback_discount) : undefined,
      quantity: open ? Number(a.quantity) || 0 : 0,
      invested: open ? Number(a.invested_amount) || 0 : 0,
      value: open ? Number(a.current_value) || 0 : 0,
      unitPriceEur: Number(a.current_price) || 0,
    };
  });

  return snapshotAtClose({
    assets,
    transactions: (txRes.data ?? []).flatMap((t) =>
      t.asset_id
        ? [
            {
              assetId: t.asset_id,
              type: t.type,
              date: t.traded_at.slice(0, 10),
              quantity: Number(t.quantity) || 0,
              total: Number(t.total) || 0,
              realizedPl: t.realized_pl == null ? null : Number(t.realized_pl),
            },
          ]
        : [],
    ),
    gramDeductions: (dedRes.data ?? []).flatMap((d) =>
      d.asset_id
        ? [
            {
              assetId: d.asset_id,
              date: d.incurred_at.slice(0, 10),
              grams: Number(d.grams_deducted) || 0,
            },
          ]
        : [],
    ),
    p2pCash: (p2pRes.data ?? []).map((m) => ({
      assetId: m.asset_id,
      date: m.occurred_on.slice(0, 10),
      type: m.type,
      amount: Number(m.amount) || 0,
    })),
    closes,
    fx,
    date,
  });
}
