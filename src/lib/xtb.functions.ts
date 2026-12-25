import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware-external";
import type { Database } from "@/integrations/supabase/external-types";
import { todayLisbon } from "@/lib/dates";
import { dbError } from "@/lib/errors";
import { replayLedger } from "@/lib/fifo";
import { recomputeAsset } from "@/lib/portfolio.functions";
import {
  convertXtbToEur,
  hasStockTransfers,
  mergeXtbRows,
  parseXtbRows,
  planXtbImport,
  staleAssets,
  xtbEventId,
  type PlannedTrade,
  type XtbImportPlan,
  type XtbParseResult,
} from "@/lib/xtb";

type SB = SupabaseClient<Database>;

/** Extratos já lidos no browser (CSV ou Excel): as operações de caixa de cada conta. */
const filesInput = z.object({
  files: z
    .array(
      z.object({
        name: z.string().max(200),
        /** Moeda da conta: os montantes das operações vêm nesta moeda. */
        currency: z.string().regex(/^[A-Z]{3}$/),
        rows: z
          .array(
            z.object({
              line: z.number().int(),
              id: z.string().max(40),
              type: z.string().max(200),
              date: z.string().nullable(),
              symbol: z.string().max(40),
              // Só interessa o início ("OPEN BUY 5 @ …"): um texto longo não recusa o extrato.
              comment: z.string().transform((c) => c.slice(0, 300)),
              // Montante ilegível (NaN): é um erro dessa linha, não do ficheiro inteiro.
              amount: z.number().or(z.nan()),
            }),
          )
          .max(20_000, "O extrato tem demasiadas linhas (máx. 20 000): exporta um período menor."),
      }),
    )
    .min(1, "Escolhe pelo menos um extrato.")
    .max(10, "Escolhe no máximo 10 extratos de cada vez."),
});
type FilesInput = z.infer<typeof filesInput>;

/**
 * Junta os extratos de várias contas num só resultado. As contas que não são
 * em EUR são convertidas ao câmbio de cada dia (o mesmo critério dos
 * movimentos manuais), porque a XTB não mostra quantos euros custaram.
 */
async function parseFiles(files: FilesInput["files"]) {
  const { getRateOnDate } = await import("@/lib/yahoo.server");
  const merged: XtbParseResult = {
    trades: [],
    dividends: [],
    ignored: [],
    errors: [],
    reversals: [],
  };
  const ignored = new Map<string, number>();
  const foreignIds = new Set<string>();
  let transfers = false;
  for (const currency of new Set(files.map((f) => f.currency))) {
    let parsed = parseXtbRows(mergeXtbRows(files.filter((f) => f.currency === currency)));
    transfers ||= hasStockTransfers(parsed);
    if (currency !== "EUR") {
      const cache = new Map<string, number | null>();
      const dates = [
        ...new Set(
          [...parsed.trades, ...parsed.dividends, ...(parsed.reversals ?? [])]
            .map((x) => x.date)
            .filter((d): d is string => !!d),
        ),
      ].sort();
      const rates = new Map<string, number | null>();
      for (const d of dates) rates.set(d, await getRateOnDate(currency, d, cache));
      parsed = convertXtbToEur(parsed, (d) => rates.get(d) ?? null);
      for (const t of parsed.trades) foreignIds.add(t.sourceId);
    }
    merged.trades.push(...parsed.trades);
    merged.dividends.push(...parsed.dividends);
    merged.reversals!.push(...(parsed.reversals ?? []));
    for (const i of parsed.ignored) ignored.set(i.type, (ignored.get(i.type) ?? 0) + i.count);
    merged.errors.push(...parsed.errors);
  }
  merged.ignored = [...ignored.entries()].map(([type, count]) => ({ type, count }));
  return { parsed: merged, transfers, foreignIds };
}

async function buildPlan(
  sb: SB,
  files: FilesInput["files"],
): Promise<{
  parsed: XtbParseResult;
  plan: XtbImportPlan;
  assetNames: Map<string, string>;
  currencyOf: Map<string, string | null>;
  /** Ativos cuja quantidade guardada não bate com os movimentos (recálculo que falhou). */
  stale: string[];
  transfers: boolean;
  foreignIds: Set<string>;
}> {
  const { parsed, transfers, foreignIds } = await parseFiles(files);
  const [assetsRes, txRes, divRes] = await Promise.all([
    sb.from("assets").select("id, name, ticker, price_source, native_currency, quantity"),
    sb
      .from("transactions")
      .select(
        "id, asset_id, type, quantity, price, fee, traded_at, created_at, source, source_event_id",
      ),
    sb
      .from("dividends")
      .select(
        "id, asset_id, source, source_event_id, ex_date, payment_date, payment_date_estimated, gross_amount",
      ),
  ]);
  for (const r of [assetsRes, txRes, divRes]) if (r.error) throw dbError(r.error);

  const assets = assetsRes.data ?? [];
  const existingTransactions = (txRes.data ?? []).map((t) => ({
    ...t,
    quantity: Number(t.quantity),
    price: Number(t.price),
    fee: Number(t.fee ?? 0),
  }));
  const plan = planXtbImport({
    parsed,
    assets,
    existingTransactions,
    existingDividends: divRes.data ?? [],
    validateLedger: (entries) => {
      replayLedger(entries);
    },
  });
  const resolved = new Set(plan.resolvedErrors);
  parsed.errors = [
    ...parsed.errors.filter((e) => !resolved.has(e.message)),
    ...plan.notices.map((message) => ({ line: 0, message })),
  ];
  const planned = new Set(plan.trades.map((t) => t.assetId));
  const quantityOf = new Map(assets.map((a) => [a.id, Number(a.quantity) || 0]));
  return {
    parsed,
    plan,
    stale: staleAssets(
      existingTransactions.filter((t) => planned.has(t.asset_id)),
      quantityOf,
    ),
    assetNames: new Map(assets.map((a) => [a.id, a.name])),
    currencyOf: new Map(assets.map((a) => [a.id, a.native_currency])),
    transfers,
    foreignIds,
  };
}

/** Erro a meio de uma importação: diz que é seguro repetir. */
function interrupted(e: unknown): Error {
  const reason = e instanceof Error ? e.message : "erro desconhecido";
  return new Error(
    `A importação ficou a meio (${reason}) Volta a importar o mesmo ficheiro: o que já entrou não se repete.`,
  );
}

/** Pré-visualização do import (não grava nada). */
export const previewXtbImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => filesInput.parse(input))
  .handler(async ({ data, context }) => {
    const { parsed, plan, transfers } = await buildPlan(context.supabase, data.files);
    return { plan, ignored: parsed.ignored, errors: parsed.errors, transfers };
  });

/**
 * Executa o import: concilia movimentos manuais iguais (passam a ter o valor
 * real em EUR do broker), insere os novos, confirma dividendos estimados e
 * recalcula as posições afetadas. Idempotente: cada operação fica marcada com
 * o ID XTB e nunca é importada duas vezes, por isso pode ser repetido.
 */
export const commitXtbImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => filesInput.parse(input))
  .handler(async ({ data, context }) => {
    const sb = context.supabase;
    const userId = context.userId;
    const { parsed, plan, assetNames, currencyOf, stale, foreignIds } = await buildPlan(
      sb,
      data.files,
    );
    if (parsed.errors.length > 0 && parsed.trades.length + parsed.dividends.length === 0) {
      throw new Error(parsed.errors[0]!.message);
    }

    // Inclui posições que uma importação interrompida deixou por recalcular.
    const affected = new Set<string>(stale);
    const tradeValues = (t: PlannedTrade["trade"]) => ({
      quantity: t.quantity,
      price: t.priceEur,
      price_native: t.priceNative,
      fee: 0,
      fee_native: 0,
      fx_rate: t.fxRate,
      // Conta em EUR: câmbio real do broker; noutra moeda, câmbio do dia.
      fx_source: foreignIds.has(t.sourceId) ? "historical" : "broker",
      total: t.amountEur,
      traded_at: t.date,
      source: "xtb",
      source_event_id: xtbEventId(t.sourceId),
    });
    let failure: unknown = null;
    try {
      const inserts = plan.trades.filter((p) => p.action === "insert");
      if (inserts.length > 0) {
        // Um só INSERT: entram todos ou nenhum. O created_at crescente guarda a
        // ordem da XTB, que decide o FIFO dentro do mesmo dia.
        const base = Date.now();
        const { error } = await sb.from("transactions").insert(
          inserts.map((p, i) => ({
            ...tradeValues(p.trade),
            user_id: userId,
            asset_id: p.assetId!,
            type: p.trade.kind,
            native_currency: currencyOf.get(p.assetId!) ?? "EUR",
            created_at: new Date(base + i).toISOString(),
          })),
        );
        if (error) throw dbError(error);
        for (const p of inserts) affected.add(p.assetId!);
      }
      for (const p of plan.trades) {
        if (p.action !== "reconcile") continue;
        const { error } = await sb
          .from("transactions")
          .update(tradeValues(p.trade))
          .eq("id", p.reconcileTxId!);
        if (error) throw dbError(error);
        affected.add(p.assetId!);
      }
    } catch (e) {
      failure = e;
    }
    // Mesmo que uma escrita falhe, as posições já mexidas têm de ficar certas.
    for (const assetId of affected) {
      try {
        await recomputeAsset(sb, assetId);
      } catch (e) {
        failure ??= e;
      }
    }
    if (failure) throw interrupted(failure);

    const { getRateOnDate } = await import("@/lib/yahoo.server");
    const today = todayLisbon();
    const fxCache = new Map<string, number | null>();
    const dividendRows = [];
    for (const p of plan.dividends) {
      if (p.action !== "confirm" && p.action !== "insert") continue;
      const d = p.dividend;
      const currency = d.currency ?? "EUR";
      const rate = await getRateOnDate(currency, d.date, fxCache);
      const values = {
        amount: d.grossEur,
        gross_amount: d.grossEur,
        tax_amount: d.taxEur,
        net_amount: d.netEur,
        paid_at: d.date,
        payment_date: d.date,
        payment_date_estimated: false,
        status: d.date <= today ? "received" : "scheduled",
        source: "xtb",
        source_event_id: xtbEventId(d.sourceId),
        ...(d.perShareNative != null ? { per_share_native: d.perShareNative } : {}),
        // Valor deste lote na moeda de origem, ao câmbio do dia do pagamento.
        ...(rate
          ? { currency, fx_rate: rate, fx_date: d.date, amount_native: d.grossEur / rate }
          : {}),
      };
      dividendRows.push({ p, values });
    }
    try {
      for (const { p, values } of dividendRows) {
        if (p.action !== "confirm") continue;
        const { error } = await sb.from("dividends").update(values).eq("id", p.confirmDividendId!);
        if (error) throw dbError(error);
      }
      const inserts = dividendRows.filter(({ p }) => p.action === "insert");
      if (inserts.length > 0) {
        const { error } = await sb.from("dividends").insert(
          inserts.map(({ p, values }) => ({
            currency: "EUR",
            fx_rate: 1,
            fx_date: null,
            amount_native: null,
            per_share_native: null,
            ...values,
            user_id: userId,
            asset_id: p.assetId,
            asset_name: assetNames.get(p.assetId!) ?? p.dividend.symbol,
          })),
        );
        if (error) throw dbError(error);
      }
    } catch (e) {
      throw interrupted(e);
    }

    return {
      summary: plan.summary,
      unmatchedSymbols: plan.unmatchedSymbols,
      blocked: plan.trades
        .filter((t) => t.action === "blocked")
        .map((t) => ({ symbol: t.trade.symbol, date: t.trade.date, reason: t.reason })),
      recomputedAssets: affected.size,
      errors: parsed.errors,
      importedAt: new Date().toISOString(),
    };
  });
