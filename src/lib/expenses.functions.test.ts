import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSupabase, type FakeRow } from "./test-support/fake-supabase";
import { callFn, TEST_USER } from "./test-support/server-fn";

vi.mock(
  "@tanstack/react-start",
  async () => (await import("./test-support/server-fn")).reactStartMock,
);
vi.mock("@/integrations/supabase/auth-middleware-external", () => ({ requireSupabaseAuth: {} }));

import { createExpense, deleteExpense } from "./expenses.functions";

const SILVER = "00000000-0000-4000-8000-0000000000c1";

const newDb = () =>
  new FakeSupabase({
    assets: [
      {
        id: SILVER,
        user_id: TEST_USER,
        class: "metal",
        name: "Prata",
        native_currency: "EUR",
        current_price: 1.5,
        status: "open",
        quantity: 100,
        invested_amount: 110,
      } satisfies FakeRow,
    ],
    transactions: [
      {
        id: "t1",
        asset_id: SILVER,
        type: "buy",
        quantity: 100,
        price: 1,
        fee: 10,
        fx_rate: 1,
        traded_at: "2026-01-05",
        created_at: "2026-01-05T10:00:00Z",
      },
    ],
    asset_expenses: [],
  });

const storage = (over: FakeRow = {}) => ({
  assetId: SILVER,
  amount: 2,
  incurred_at: "2026-02-01",
  grams_deducted: 4,
  price_per_gram: 0.5,
  ...over,
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("taxas de armazenamento dos metais", () => {
  it("paga em gramas: reduz a quantidade e o custo total fica nos gramas que restam", async () => {
    const db = newDb();
    await callFn(createExpense, storage(), db);
    expect(db.rows("assets")[0]).toMatchObject({
      quantity: 96,
      current_value: 144,
      realized_pl: 0,
    });
    expect(db.rows("assets")[0]!["invested_amount"]).toBeCloseTo(110);
    expect(db.rows("assets")[0]!["average_price"]).toBeCloseTo(110 / 96);
  });

  it("paga em dinheiro: não mexe na posição", async () => {
    const db = newDb();
    const before = structuredClone(db.rows("assets"));
    await callFn(createExpense, storage({ grams_deducted: 0, price_per_gram: null }), db);
    expect(db.rows("asset_expenses")).toHaveLength(1);
    expect(db.rows("assets")).toEqual(before);
  });

  it("não deixa deduzir mais gramas do que havia nessa data, nem grava", async () => {
    const db = newDb();
    await expect(callFn(createExpense, storage({ grams_deducted: 101 }), db)).rejects.toThrow();
    const early = storage({ incurred_at: "2026-01-01" });
    await expect(callFn(createExpense, early, db)).rejects.toThrow();
    expect(db.rows("asset_expenses")).toHaveLength(0);
  });

  it("apagar a taxa devolve os gramas", async () => {
    const db = newDb();
    const row = await callFn(createExpense, storage(), db);
    await callFn(deleteExpense, { id: row.id }, db);
    expect(db.rows("assets")[0]).toMatchObject({ quantity: 100 });
    expect(db.rows("assets")[0]!["invested_amount"]).toBeCloseTo(110);
  });

  it("se o recálculo falhar, a taxa não fica gravada", async () => {
    const db = newDb();
    db.failNext("assets", "update");
    await expect(callFn(createExpense, storage(), db)).rejects.toThrow();
    expect(db.rows("asset_expenses")).toHaveLength(0);
  });
});
