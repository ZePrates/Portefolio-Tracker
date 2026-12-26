/**
 * Orquestração da tarefa diária: para cada utilizador com posições abertas,
 * atualiza os preços e guarda a fotografia do dia. Um utilizador que falhe
 * não impede os restantes. As dependências entram por parâmetro para poder
 * ser testada sem rede nem base de dados.
 */

export interface DailySnapshotDeps {
  listUserIds: () => Promise<string[]>;
  refreshPrices: (userId: string) => Promise<{ updated: number; failed: string[] }>;
  takeSnapshot: (userId: string) => Promise<void>;
  /** Fechos diários por ativo (opcional; uma falha não conta como erro do utilizador). */
  syncPriceHistory?: (userId: string) => Promise<{ rows: number; failed: string[] }>;
}

export interface DailySnapshotResult {
  users: number;
  ok: number;
  failed: Array<{ userId: string; error: string }>;
  pricesUpdated: number;
  priceFailures: number;
  historyRows: number;
  historyFailures: number;
}

export async function runDailySnapshots(deps: DailySnapshotDeps): Promise<DailySnapshotResult> {
  const ids = [...new Set(await deps.listUserIds())];
  const result: DailySnapshotResult = {
    users: ids.length,
    ok: 0,
    failed: [],
    pricesUpdated: 0,
    priceFailures: 0,
    historyRows: 0,
    historyFailures: 0,
  };
  for (const userId of ids) {
    try {
      // Preços primeiro; se a atualização falhar, a fotografia usa os últimos preços guardados.
      try {
        const r = await deps.refreshPrices(userId);
        result.pricesUpdated += r.updated;
        result.priceFailures += r.failed.length;
      } catch {
        result.priceFailures += 1;
      }
      // Os fechos antes da fotografia: uma execução atrasada para o dia seguinte
      // avalia a carteira com o fecho do dia a que a fotografia pertence.
      if (deps.syncPriceHistory) {
        try {
          const h = await deps.syncPriceHistory(userId);
          result.historyRows += h.rows;
          result.historyFailures += h.failed.length;
        } catch {
          result.historyFailures += 1;
        }
      }
      await deps.takeSnapshot(userId);
      result.ok += 1;
    } catch (e) {
      result.failed.push({ userId, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return result;
}

/** Hora do agendamento (`.github/workflows/daily-snapshot.yml`), em minutos UTC. */
export const CRON_SLOT_UTC_MINUTES = 21 * 60 + 30;

/**
 * Data da fotografia da tarefa diária: o dia do último agendamento das 21:30
 * UTC. O GitHub já o atrasou mais de 9 horas (o de 07/12/2026 correu a 08/12 às
 * 07:14 UTC) e, com um limite fixo de horas, a fotografia ficava no dia
 * seguinte. Uma execução manual a meio do dia trata da do dia anterior, com os
 * fechos desse dia (ver `takeSnapshot`), e não grava preços a meio da sessão.
 * Às 21:30 UTC a data de Lisboa é a mesma, no inverno e no verão.
 */
export function cronSnapshotDate(now: Date = new Date()): string {
  return new Date(now.getTime() - CRON_SLOT_UTC_MINUTES * 60_000).toISOString().slice(0, 10);
}

/**
 * A fotografia de `date` já foi gravada depois do fecho (21:30 UTC desse dia)?
 * Se sim, a execução de reserva não a substitui: regravava-a com os fechos do
 * Yahoo, por vezes incompletos ou com um valor isolado errado.
 */
export function hasClosingSnapshot(date: string, updatedAt: string | null | undefined): boolean {
  if (!updatedAt) return false;
  const close = Date.parse(`${date}T00:00:00Z`) + CRON_SLOT_UTC_MINUTES * 60_000;
  return Date.parse(updatedAt) >= close;
}

/**
 * Problema com a chave de EXTERNAL_SUPABASE_SERVICE_KEY, ou null se serve.
 * A chave publicável (sb_publishable_) está sujeita ao RLS: as leituras vêm
 * vazias e a tarefa acabaria "com sucesso" sem fazer nada.
 */
export function serviceKeyProblem(key: string | undefined): string | null {
  if (!key) return "EXTERNAL_SUPABASE_SERVICE_KEY em falta: sem acesso à base de dados.";
  if (key.startsWith("sb_publishable_")) {
    return "EXTERNAL_SUPABASE_SERVICE_KEY tem a chave publicável (sb_publishable_): é precisa a chave secreta (sb_secret_).";
  }
  return null;
}

/**
 * Código HTTP da tarefa: 500 se não encontrou nenhum utilizador (chave sem
 * acesso ou base vazia), 207 se algum falhou, 200 se correu tudo. Assim uma
 * execução que não faz nada aparece como falhada no histórico do GitHub Actions.
 */
export function dailySnapshotStatus(result: DailySnapshotResult): number {
  if (result.users === 0) return 500;
  return result.failed.length > 0 ? 207 : 200;
}

export interface OpenAppSnapshotPlan {
  /** Atualizar as cotações antes de gravar (as últimas não são de hoje). */
  refresh: boolean;
  /** Gravar (ou regravar) a fotografia de hoje. */
  snapshot: boolean;
}

/**
 * O que fazer ao abrir a app. Se as cotações não são de hoje, atualiza-as
 * primeiro e regrava a fotografia do dia, para não ficar gravado um valor
 * com preços de dias anteriores. Usa a cotação mais recente (e não a mais
 * antiga): um ativo que falhe sempre não faz repetir a atualização.
 */
export function planOpenAppSnapshot(input: {
  today: string;
  hasTodaySnapshot: boolean;
  /** Data (YYYY-MM-DD, Lisboa) da cotação mais recente; null sem cotações. */
  latestPriceDate: string | null;
  /** Há posições abertas com cotação (tudo exceto P2P). */
  hasPricedAssets: boolean;
}): OpenAppSnapshotPlan {
  const refresh =
    input.hasPricedAssets &&
    (input.latestPriceDate === null || input.latestPriceDate < input.today);
  return { refresh, snapshot: refresh || !input.hasTodaySnapshot };
}

export type PriceFreshness = "today" | "old" | "stale" | "none";

/**
 * Frescura das cotações mostrada no Dashboard: de hoje, de dias anteriores
 * ou desatualizadas (a partir de `staleDays` dias).
 */
export function priceFreshness(
  latestPriceDate: string | null,
  today: string,
  staleDays: number,
): { level: PriceFreshness; days: number } {
  if (!latestPriceDate) return { level: "none", days: 0 };
  const days = Math.max(
    0,
    Math.round(
      (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${latestPriceDate}T00:00:00Z`)) / 86_400_000,
    ),
  );
  if (days === 0) return { level: "today", days };
  return { level: days >= staleDays ? "stale" : "old", days };
}
