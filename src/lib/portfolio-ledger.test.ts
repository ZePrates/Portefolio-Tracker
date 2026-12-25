import { describe, expect, it } from "vitest";
import { insertTrade, isRepeatedTrade, recomputeAsset } from "./portfolio.functions";

type Row = Record<string, unknown> & { id: string };
type Tables = Record<"assets" | "transactions" | "asset_expenses", Row[]>;

/** Base em memória com as operações usadas pelo livro de movimentos. */
function memoryDb(
  tables: Tables,
  hooks: { beforeAssetUpdate?: () => void; failAssetUpdate?: () => boolean } = {},
) {
  let seq = 0;
  const from = (name: keyof Tables) => {
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: Record<string, unknown> = {};
    let single = false;
    const filters: ((r: Row) => boolean)[] = [];
    const run = () => {
      const rows = tables[name];
      if (op === "insert") {
        const row = { id: `new${++seq}`, created_at: new Date().toISOString(), ...payload };
        rows.push(row as Row);
        return { data: single ? { ...row } : [{ ...row }], error: null };
      }
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (op === "update") {
        if (name === "assets") {
          hooks.beforeAssetUpdate?.();
          if (hooks.failAssetUpdate?.()) return { data: null, error: { message: "em baixo" } };
        }
        for (const r of hit) Object.assign(r, payload);
      }
      if (op === "delete") for (const r of hit) rows.splice(rows.indexOf(r), 1);
      const copy = hit.map((r) => ({ ...r }));
      return { data: single ? (copy[0] ?? null) : copy, error: null };
    };
    const q = {
      select: () => q,
      insert: (v: Record<string, unknown>) => ((op = "insert"), (payload = v), q),
      update: (v: Record<string, unknown>) => ((op = "update"), (payload = v), q),
      delete: () => ((op = "delete"), q),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      gt: (c: string, v: number) => (filters.push((r) => Number(r[c]) > v), q),
      order: () => q,
      single: () => ((single = true), q),
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
        Promise.resolve().then(run).then(ok, ko),
    };
    return q;
  };
  return { from } as unknown as Parameters<typeof recomputeAsset>[0];
}

const asset = (): Row => ({
  id: "a1",
  class: "etf",
  native_currency: "EUR",
  quantity: 0,
  average_price: 0,
  current_price: 12,
  current_price_native: 12,
  purchase_price_native: null,
  status: "open",
});
const buy = (id: string, quantity: number): Row => ({
  id,
  asset_id: "a1",
  type: "buy",
  source: "manual",
  quantity,
  price: 10,
  price_native: 10,
  fee: 0,
  fee_native: 0,
  fx_rate: 1,
  traded_at: "2026-01-05",
  created_at: "2026-01-05T10:00:00.000Z",
});
const trade = {
  assetId: "a1",
  quantity: 5,
  price_native: 10,
  fee_native: 0,
  traded_at: "2026-02-02",
  fx_rate: null,
  notes: null,
  premium_rate: null,
};

describe("recomputeAsset com gravações ao mesmo tempo", () => {
  it("se o livro mudar a meio, os totais ficam com todos os movimentos", async () => {
    const tables: Tables = { assets: [asset()], transactions: [buy("t1", 3)], asset_expenses: [] };
    let first = true;
    const db = memoryDb(tables, {
      // Outra gravação entra depois da leitura e antes da escrita dos totais.
      beforeAssetUpdate: () => {
        if (first) tables.transactions.push(buy("t2", 4));
        first = false;
      },
    });
    const r = await recomputeAsset(db, "a1");
    expect(r.quantity).toBe(7);
    expect(tables.assets[0]).toMatchObject({ quantity: 7, invested_amount: 70 });
  });
});

describe("insertTrade", () => {
  it("um duplo clique regista uma só compra", async () => {
    const tables: Tables = { assets: [asset()], transactions: [], asset_expenses: [] };
    const db = memoryDb(tables);
    const results = await Promise.allSettled([
      insertTrade(db, "u1", "buy", trade),
      insertTrade(db, "u1", "buy", trade),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(tables.transactions).toHaveLength(1);
    expect(tables.assets[0]).toMatchObject({ quantity: 5, invested_amount: 50 });
  });

  it("se os totais não gravarem, o movimento é desfeito e os totais voltam a bater certo", async () => {
    const tables: Tables = { assets: [asset()], transactions: [buy("t1", 3)], asset_expenses: [] };
    let calls = 0;
    const db = memoryDb(tables, { failAssetUpdate: () => ++calls === 1 });
    await expect(insertTrade(db, "u1", "buy", trade)).rejects.toThrow();
    expect(tables.transactions.map((t) => t.id)).toEqual(["t1"]);
    expect(tables.assets[0]).toMatchObject({ quantity: 3, invested_amount: 30 });
  });
});

describe("isRepeatedTrade", () => {
  const at = (id: string, s: number) => ({
    id,
    created_at: new Date(Date.UTC(2026, 0, 5, 10, 0, s)).toISOString(),
  });
  it("só conta o que foi gravado antes e há menos de 20 segundos", () => {
    expect(isRepeatedTrade(at("b", 5), [at("a", 4), at("b", 5)])).toBe(true);
    expect(isRepeatedTrade(at("a", 4), [at("a", 4), at("b", 5)])).toBe(false);
    expect(isRepeatedTrade(at("b", 45), [at("a", 4)])).toBe(false);
  });
  it("no mesmo instante fica o de menor id", () => {
    expect(isRepeatedTrade(at("b", 5), [at("a", 5)])).toBe(true);
    expect(isRepeatedTrade(at("a", 5), [at("b", 5)])).toBe(false);
  });
});
