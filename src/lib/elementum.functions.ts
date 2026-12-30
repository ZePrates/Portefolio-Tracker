import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware-external";
import type { Database } from "@/integrations/supabase/external-types";
import { todayLisbon } from "@/lib/dates";
import {
  elementumBuyEventId,
  mergeStatements,
  parseElementumText,
  planElementumImport,
  type ElementumPlan,
  type ElementumStatement,
} from "@/lib/elementum";
import { dbError } from "@/lib/errors";
import { buildOpenLots, replayLedger, totalQuantity } from "@/lib/fifo";
import { formatNumber, formatPct } from "@/lib/format";
import { splitMetalPurchase } from "@/lib/metals";
import { loadPosition, recomputeAsset } from "@/lib/portfolio.functions";
import { takeSnapshot } from "@/lib/snapshots.functions";

type SB = SupabaseClient<Database>;

/** O PDF é lido no browser: aqui só chega o texto. */
const filesInput = z.object({
  files: z
    .array(
      z.object({
        name: z.string().max(200),
        text: z.string().max(200_000, "O PDF tem texto a mais para ser um extrato da Elementum."),
      }),
    )
    .min(1, "Escolhe pelo menos um PDF.")
    .max(12, "Escolhe no máximo 12 PDF de cada vez."),
});
type Files = z.infer<typeof filesInput>["files"];

const normalizeRef = (ref: string | null) => (ref ?? "").replace(/\s/g, "").toUpperCase();

/** O metal deste depósito: pela referência do cofre ou, sem ela, o único da Elementum. */
function matchAsset<
  T extends { vault_ref: string | null; custodian: string | null; metal_type: string | null },
>(assets: T[], s: ElementumStatement): T | null {
  const byRef = assets.find((a) => normalizeRef(a.vault_ref) === normalizeRef(s.depositRef));
  if (byRef) return byRef;
  const loose = assets.filter(
    (a) =>
      !a.vault_ref &&
      /elementum/i.test(a.custodian ?? "") &&
      (a.metal_type ?? "").toLowerCase() === (s.metal ?? "").toLowerCase(),
  );
  return loose.length === 1 ? loose[0]! : null;
}

/** Linhas a gravar, da mais antiga para a mais recente. */
const newRows = (plan: ElementumPlan) =>
  plan.rows
    .filter((r) => r.action === "insert")
    .map((r) => r.row)
    .sort((a, b) => a.date.localeCompare(b.date));

async function buildPlans(sb: SB, files: Files) {
  const errors: string[] = [];
  const byDeposit = new Map<string, ElementumStatement[]>();
  for (const f of files) {
    const s = parseElementumText(f.text);
    if (!s.depositRef) {
      errors.push(`${f.name}: não é a página de um depósito da Elementum.`);
    } else if (s.rows.length === 0) {
      errors.push(
        s.collapsed.length > 0
          ? `${f.name}: as linhas estão todas fechadas. No portal, toca em cada data para a abrir e guarda o PDF outra vez.`
          : `${f.name}: não encontrei movimentos. Guarda a página no telemóvel, com a sequência histórica visível.`,
      );
    } else {
      const list = byDeposit.get(s.depositRef) ?? [];
      byDeposit.set(s.depositRef, [...list, s]);
    }
  }

  const { data, error } = await sb
    .from("assets")
    .select("id, name, vault_ref, custodian, metal_type")
    .eq("class", "metal");
  if (error) throw dbError(error);

  const plans: Array<{
    plan: ElementumPlan;
    position: Awaited<ReturnType<typeof loadPosition>>;
  }> = [];
  for (const [ref, list] of byDeposit) {
    const statement = mergeStatements(list);
    const asset = matchAsset(data ?? [], statement);
    if (!asset) {
      errors.push(
        `Não há nenhum metal na carteira com o depósito ${ref}. Adiciona-o primeiro e escreve essa referência no campo do cofre.`,
      );
      continue;
    }
    const position = await loadPosition(sb, asset.id);
    const plan = planElementumImport({
      statement,
      asset,
      today: todayLisbon(),
      existing: {
        buys: position.txs
          .filter((t) => t.type === "buy")
          .map((t) => ({
            id: t.id,
            date: t.traded_at,
            grams: Number(t.quantity),
            amount: Number(t.total),
          })),
        fees: position.inKindFees.map((f) => ({
          id: f.id,
          date: f.incurred_at,
          grams: f.grams,
          amount: f.amount,
        })),
        gramsHeld: totalQuantity(buildOpenLots(position.entries)),
        lastDate:
          position.entries
            .map((e) => e.traded_at)
            .sort()
            .at(-1) ?? null,
      },
    });
    // Sem as compras antigas, uma taxa tirava do cofre mais gramas do que lá havia.
    try {
      replayLedger([
        ...position.entries,
        ...newRows(plan).map((r) => ({
          type: r.kind === "buy" ? "buy" : "storage",
          quantity: Math.abs(r.grams!),
          price: r.pricePerGram!,
          fee: 0,
          traded_at: r.date,
        })),
      ]);
    } catch {
      errors.push(
        `Depósito ${ref}: faltam compras anteriores a estas taxas. Junta os PDF das páginas mais antigas do histórico e importa-os todos de uma vez.`,
      );
      continue;
    }
    plans.push({ plan, position });
  }
  return { plans, errors };
}

/** Pré-visualização (não grava nada). */
export const previewElementumImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => filesInput.parse(input))
  .handler(async ({ data, context }) => {
    const { plans, errors } = await buildPlans(context.supabase, data.files);
    return { plans: plans.map((p) => p.plan), errors };
  });

type TxInsert = Database["public"]["Tables"]["transactions"]["Insert"];
type FeeInsert = Database["public"]["Tables"]["asset_expenses"]["Insert"];

async function commitPlan(
  sb: SB,
  userId: string,
  { plan, position }: Awaited<ReturnType<typeof buildPlans>>["plans"][number],
) {
  const rows = newRows(plan);
  if (rows.length === 0) return;
  const base = { user_id: userId, asset_id: plan.assetId };
  const taken = new Set(position.txs.flatMap((t) => t.source_event_id ?? []));

  const buys: TxInsert[] = rows
    .filter((r) => r.kind === "buy")
    .map((r) => {
      const split = splitMetalPurchase(r.amount!, r.grams!, r.premiumRate!);
      return {
        ...base,
        type: "buy",
        quantity: r.grams!,
        price: split.spot,
        price_native: split.spot,
        fee: split.premium,
        fee_native: split.premium,
        total: r.amount!,
        premium_rate: r.premiumRate,
        traded_at: r.date,
        source: "elementum",
        source_event_id: elementumBuyEventId(plan.depositRef, r.date, taken),
        notes: `Elementum · ${formatNumber(r.pricePerGram!, 3)} €/g pago (ágio ${formatPct(r.premiumRate! * 100, 2)})`,
      };
    });
  const fees: FeeInsert[] = rows
    .filter((r) => r.kind === "storage")
    .map((r) => ({
      ...base,
      type: "storage",
      amount: r.amount!,
      amount_native: r.amount!,
      incurred_at: r.date,
      grams_deducted: Math.abs(r.grams!),
      price_per_gram: r.pricePerGram,
      notes: "Elementum · fatura taxa de armazenamento (paga em gramas)",
    }));

  // Entra tudo ou nada: se algo falhar, sai o que esta importação gravou.
  const written = { transactions: [] as string[], asset_expenses: [] as string[] };
  try {
    if (buys.length > 0) {
      const res = await sb.from("transactions").insert(buys).select("id");
      if (res.error) throw dbError(res.error);
      written.transactions = (res.data ?? []).map((r) => r.id);
    }
    if (fees.length > 0) {
      const res = await sb.from("asset_expenses").insert(fees).select("id");
      if (res.error) throw dbError(res.error);
      written.asset_expenses = (res.data ?? []).map((r) => r.id);
    }
    await recomputeAsset(sb, plan.assetId);
  } catch (e) {
    for (const table of ["transactions", "asset_expenses"] as const) {
      if (written[table].length === 0) continue;
      const { error } = await sb.from(table).delete().in("id", written[table]);
      if (error) console.error("[db] não foi possível desfazer a importação:", error.code);
    }
    await recomputeAsset(sb, plan.assetId).catch(() => undefined);
    throw e;
  }
}

/**
 * Importa os movimentos novos: compras (spot + ágio) e taxas de armazenamento
 * pagas em gramas. O que já está registado, à mão ou por importação, não se repete.
 */
export const commitElementumImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => filesInput.parse(input))
  .handler(async ({ data, context }) => {
    const sb = context.supabase;
    const { plans, errors } = await buildPlans(sb, data.files);
    if (plans.length === 0) throw new Error(errors[0] ?? "Não há nada para importar.");
    for (const p of plans) await commitPlan(sb, context.userId, p);

    const buys = plans.reduce((s, p) => s + p.plan.summary.buys, 0);
    const fees = plans.reduce((s, p) => s + p.plan.summary.fees, 0);
    let warning: string | null = null;
    if (buys + fees > 0) {
      // O desempenho lê o capital investido das fotografias (como na Scramble).
      try {
        await takeSnapshot(sb, context.userId, todayLisbon());
      } catch (e) {
        console.error("[snapshot] falhou depois da importação da Elementum:", e);
        warning =
          "Movimentos importados, mas a fotografia de hoje não foi gravada: atualiza as cotações para acertar o desempenho.";
      }
    }
    return { buys, fees, warning };
  });
