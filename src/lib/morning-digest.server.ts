/**
 * Resumo das 9h — leitura dos dados e cotações (só servidor).
 * Filtra sempre por `user_id`, para poder correr com o cliente de administração
 * (tarefa agendada), que não passa pelas regras RLS.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/external-types";
import { addDaysISO } from "@/lib/dates";
import { dbError } from "@/lib/errors";
import { assetCurrentValue, isOpenPosition, type Asset } from "@/lib/portfolio-types";
import {
  buildMorningDigest,
  digestSummaryLine,
  lastSessionChange,
  type DigestPosition,
  type DigestWatchItem,
  type MorningDigest,
} from "@/lib/morning-digest";

type Db = SupabaseClient<Database>;

/** Pequena concorrência para não sobrecarregar o Yahoo. */
async function mapLimited<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function loadMorningDigest(
  db: Db,
  userId: string,
  today: string,
): Promise<MorningDigest> {
  const { fetchYahooHistory, yahooSymbolFor } = await import("@/lib/yahoo.server");
  const { metalSymbol } = await import("@/lib/metals.server");

  const [assetsRes, divRes, snapRes, watchRes] = await Promise.all([
    db.from("assets").select("*").eq("user_id", userId).neq("status", "closed"),
    db
      .from("dividends")
      .select("asset_name, ex_date, payment_date, paid_at, status")
      .eq("user_id", userId)
      .or(`ex_date.gte.${today},payment_date.gte.${today}`),
    db
      .from("portfolio_snapshots")
      .select("snapshot_date")
      .eq("user_id", userId)
      .eq("scope", "total")
      .order("snapshot_date", { ascending: false })
      .limit(1),
    db
      .from("watchlist")
      .select("symbol, name, target_price")
      .eq("user_id", userId)
      .not("target_price", "is", null),
  ]);
  if (assetsRes.error) throw dbError(assetsRes.error);
  if (divRes.error) throw dbError(divRes.error);
  if (snapRes.error) throw dbError(snapRes.error);
  if (watchRes.error) throw dbError(watchRes.error);

  const assets = ((assetsRes.data ?? []) as unknown as Asset[]).filter(
    (a) => isOpenPosition(a) && a.class !== "p2p",
  );
  const from = addDaysISO(today, -12);

  // Fechos das posições: os guardados em asset_price_history, completados
  // primeiro (a tarefa das 21:30 pode ter atrasado). Best-effort: sem rede,
  // usa o que já está guardado; um ativo sem fechos guardados vai ao Yahoo.
  try {
    const { syncPriceHistory } = await import("@/lib/price-history.server");
    await syncPriceHistory(db as unknown as import("@/lib/prices.server").PricesDb, userId);
  } catch {
    // Segue com os fechos já guardados.
  }
  const storedRes = await db
    .from("asset_price_history")
    .select("asset_id, price_date, close")
    .eq("user_id", userId)
    .gte("price_date", from)
    .lt("price_date", today);
  if (storedRes.error) throw dbError(storedRes.error);
  const storedByAsset = new Map<string, { date: string; value: number }[]>();
  for (const r of storedRes.data ?? []) {
    const list = storedByAsset.get(r.asset_id) ?? [];
    list.push({ date: r.price_date, value: Number(r.close) });
    storedByAsset.set(r.asset_id, list);
  }

  const positions = await mapLimited(assets, 5, async (a): Promise<DigestPosition> => {
    let session = lastSessionChange(storedByAsset.get(a.id) ?? [], today);
    if (!session) {
      const symbol = a.class === "metal" ? metalSymbol(a.metal_type, a.ticker) : yahooSymbolFor(a);
      const history = symbol ? await fetchYahooHistory(symbol, from, today) : null;
      session = history ? lastSessionChange(history.points, today) : null;
    }
    return {
      name: a.name,
      ticker: a.class === "metal" ? (a.metal_type ?? a.name) : a.ticker,
      valueEUR: assetCurrentValue(a),
      priceEUR: Number(a.current_price) || 0,
      averagePriceEUR: Number(a.average_price) || 0,
      session,
      priceUpdatedAt: a.price_updated_at ?? null,
    };
  });

  // Watchlist com preço-alvo. O alvo está na unidade principal da moeda (GBP,
  // não GBp, como na página Avaliação): os fechos em cêntimos passam para lá.
  const watchlist = await mapLimited(
    watchRes.data ?? [],
    5,
    async (w): Promise<DigestWatchItem> => {
      const history = await fetchYahooHistory(w.symbol, from, today);
      const session = history ? lastSessionChange(history.points, today) : null;
      const factor = history?.factor ?? 1;
      return {
        symbol: w.symbol,
        name: w.name,
        targetPrice: w.target_price == null ? null : Number(w.target_price),
        session: session && {
          ...session,
          previous: session.previous * factor,
          close: session.close * factor,
        },
      };
    },
  );

  const status = (s: string | null) => (s ?? "").toLowerCase();
  return buildMorningDigest({
    watchlist,
    today,
    positions,
    dividends: (divRes.data ?? []).map((d) => ({
      assetName: d.asset_name,
      exDate: d.ex_date,
      paymentDate: d.payment_date,
      received:
        status(d.status) === "received" ||
        (!!d.payment_date && d.payment_date < today && status(d.status) !== "scheduled"),
    })),
    lastSnapshotDate: snapRes.data?.[0]?.snapshot_date ?? null,
  });
}

export type DigestOutcome = "sent" | "already" | "no_devices" | "failed";

/** Uma reserva sem resumo há mais tempo do que isto é de uma execução que morreu a meio. */
const ABANDONED_MS = 15 * 60_000;

/**
 * Reserva o envio de hoje (uma linha por utilizador e dia em `notification_log`).
 * Devolve false se já foi enviado ou se outro agendamento o está a enviar.
 * Um erro da base de dados não conta como "já enviado": lança.
 */
async function reserveDigest(db: Db, userId: string, today: string, now: Date): Promise<boolean> {
  const { error } = await db
    .from("notification_log")
    .insert({ user_id: userId, kind: "morning_digest", sent_on: today });
  if (!error) return true;
  if (error.code !== "23505") throw dbError(error);
  // Retoma uma reserva abandonada; o filtro garante que só uma execução a apanha.
  const { data, error: takeError } = await db
    .from("notification_log")
    .update({ created_at: now.toISOString() })
    .eq("user_id", userId)
    .eq("kind", "morning_digest")
    .eq("sent_on", today)
    .is("summary", null)
    .lt("created_at", new Date(now.getTime() - ABANDONED_MS).toISOString())
    .select("sent_on");
  if (takeError) throw dbError(takeError);
  return (data ?? []).length > 0;
}

/**
 * Envia o resumo de hoje a um utilizador, no máximo uma vez. Se nada chegou a ser
 * entregue (cotações, base de dados ou serviço de push em baixo), liberta a reserva
 * para o agendamento seguinte voltar a tentar; antes, a primeira falha gastava o dia.
 */
export async function deliverMorningDigest(
  db: Db,
  userId: string,
  today: string,
  deps: {
    load: (db: Db, userId: string, today: string) => Promise<MorningDigest>;
    send: (digest: MorningDigest) => Promise<{ sent: number; removed: number; failed: number }>;
    now?: Date;
  },
): Promise<DigestOutcome> {
  if (!(await reserveDigest(db, userId, today, deps.now ?? new Date()))) return "already";
  const release = () =>
    db
      .from("notification_log")
      .delete()
      .eq("user_id", userId)
      .eq("kind", "morning_digest")
      .eq("sent_on", today);
  let digest: MorningDigest;
  let sent: { sent: number; removed: number; failed: number };
  try {
    digest = await deps.load(db, userId, today);
    sent = await deps.send(digest);
  } catch (e) {
    await release();
    throw e;
  }
  if (sent.sent === 0 && sent.failed > 0) {
    await release();
    return "failed";
  }
  const { error } = await db
    .from("notification_log")
    .update({ summary: { line: digestSummaryLine(digest), ...sent } })
    .eq("user_id", userId)
    .eq("kind", "morning_digest")
    .eq("sent_on", today);
  if (error) console.error("[morning-digest] registo do envio:", error.code);
  return sent.sent > 0 ? "sent" : "no_devices";
}
