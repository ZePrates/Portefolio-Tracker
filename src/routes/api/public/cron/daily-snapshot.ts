import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/**
 * Tarefa diária (GET: agendamento da Vercel; POST: GitHub Actions e execuções manuais):
 * atualiza os preços de cada utilizador com posições abertas e guarda a fotografia do dia, para os gráficos de
 * Desempenho terem o valor real da carteira mesmo nos dias em que a app não
 * é aberta. Pode correr mais do que uma vez por dia. Protegida pelo segredo de cron (Authorization: Bearer …).
 */
async function handleDailySnapshot(request: Request): Promise<Response> {
  const denied = await authenticateCronRequest(request);
  if (denied) return denied;

  const { runDailySnapshots, serviceKeyProblem, dailySnapshotStatus, cronSnapshotDate } =
    await import("@/lib/daily-snapshot");
  // Fixada no início: com vários utilizadores, a meia-noite não divide a execução.
  const snapshotDate = cronSnapshotDate();
  const keyProblem = serviceKeyProblem(process.env["EXTERNAL_SUPABASE_SERVICE_KEY"]);
  if (keyProblem) return Response.json({ error: keyProblem }, { status: 500 });

  const { getExternalAdminClient } = await import("@/integrations/supabase/admin-external.server");
  const admin = getExternalAdminClient();
  if (!admin) {
    return Response.json(
      { error: "Sem acesso à base de dados externa (URL ou chave em falta)." },
      { status: 500 },
    );
  }
  const db = admin as unknown as import("@/lib/prices.server").PricesDb;
  const { refreshPrices } = await import("@/lib/prices.server");
  const { takeSnapshot } = await import("@/lib/snapshots.functions");
  const { syncPriceHistory } = await import("@/lib/price-history.server");

  const { eveningSnapshotDone } = await import("@/lib/cron-snapshot");
  const { todayLisbon } = await import("@/lib/dates");
  const today = todayLisbon();

  const readSnapshot = async (userId: string) => {
    const { data, error } = await db
      .from("portfolio_snapshots")
      .select("id")
      .eq("user_id", userId)
      .eq("scope", "total")
      .eq("snapshot_date", snapshotDate)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  };
  /** Utilizadores cuja fotografia desse dia já foi tirada à noite (execução de reserva). */
  const done = new Set<string>();

  const result = await runDailySnapshots({
    listUserIds: async () => {
      const { data, error } = await db.from("assets").select("user_id").neq("status", "closed");
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => r.user_id);
    },
    refreshPrices: async (userId) => {
      const { data: latest } = await db
        .from("assets")
        .select("price_updated_at")
        .eq("user_id", userId)
        .not("price_updated_at", "is", null)
        .order("price_updated_at", { ascending: false })
        .limit(1);
      const already = eveningSnapshotDone({
        snapshotDate,
        today,
        exists: (await readSnapshot(userId)) !== null,
        latestPriceAt: latest?.[0]?.price_updated_at ?? null,
      });
      if (already) done.add(userId);
      const r = await refreshPrices(db, userId, { class: null, assetId: null });
      return { updated: r.updated, failed: r.failed };
    },
    takeSnapshot: async (userId) => {
      if (done.has(userId)) return;
      await takeSnapshot(db, userId, snapshotDate);
      // Sem esta leitura, uma fotografia que não gravou passava por execução bem-sucedida.
      if (!(await readSnapshot(userId))) throw new Error("A fotografia do dia não ficou gravada.");
    },
    syncPriceHistory: (userId) => syncPriceHistory(db, userId),
  });
  // A resposta aparece nos registos do GitHub: ids e mensagens da base de dados
  // ficam só nos da Vercel.
  for (const f of result.failed) console.error("[daily-snapshot]", f.userId, f.error);
  return Response.json(
    { ...result, failed: result.failed.length, alreadyTaken: done.size, snapshotDate },
    { status: dailySnapshotStatus(result) },
  );
}

export const Route = createFileRoute("/api/public/cron/daily-snapshot")({
  server: {
    handlers: {
      // GET: agendamento da Vercel (envia o CRON_SECRET no cabeçalho Authorization).
      GET: ({ request }) => handleDailySnapshot(request),
      // POST: agendamento no GitHub Actions e execuções manuais.
      POST: ({ request }) => handleDailySnapshot(request),
    },
  },
});
