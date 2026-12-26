import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSupabase, type FakeRow } from "./test-support/fake-supabase";
import { callFn, TEST_USER } from "./test-support/server-fn";

const { getRateOnDate } = vi.hoisted(() => ({ getRateOnDate: vi.fn() }));
vi.mock(
  "@tanstack/react-start",
  async () => (await import("./test-support/server-fn")).reactStartMock,
);
vi.mock("@/integrations/supabase/auth-middleware-external", () => ({ requireSupabaseAuth: {} }));

vi.mock("@/lib/yahoo.server", () => ({ getRateOnDate }));

import { commitXtbImport, previewXtbImport } from "./xtb.functions";

const O = "00000000-0000-4000-8000-0000000000b1";

const newDb = (over: { transactions?: FakeRow[]; dividends?: FakeRow[] } = {}) =>
  new FakeSupabase({
    assets: [
      {
        id: O,
        user_id: TEST_USER,
        class: "reit",
        name: "Realty Teste",
        ticker: "O.US",
        price_source: null,
        native_currency: "USD",
        current_price: 50,
        current_price_native: 55,
        fx_rate: 0.9,
        status: "open",
      },
    ],
    transactions: over.transactions ?? [],
    dividends: over.dividends ?? [],
    asset_expenses: [],
  });

let line = 0;
const op = (id: string, type: string, date: string, comment: string, amount: number) => ({
  line: ++line,
  id,
  type,
  date,
  symbol: "O.US",
  comment,
  amount,
});
const BUY = op("502", "Stock purchase", "2025-01-02", "OPEN BUY 10 @ 55.00", -528);
const SELL = op("506", "Stock sale", "2025-11-20", "CLOSE BUY 4 @ 60.00", 230.4);
const DIV = op("504", "DIVIDENT", "2025-03-14", "O.US USD 0.2640/ SHR", 2.53);
const TAX = op("505", "Withholding Tax", "2025-03-14", "O.US USD WHT 15%", -0.38);
const statement = (rows: unknown[], currency = "EUR") => ({
  files: [{ name: "extrato.csv", currency, rows }],
});

beforeEach(() => {
  getRateOnDate.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("importar o extrato XTB", () => {
  it("grava o valor real em euros do broker e recalcula a posição", async () => {
    const db = newDb();
    await callFn(commitXtbImport, statement([BUY, SELL, DIV, TAX]), db);

    expect(db.rows("transactions")).toHaveLength(2);
    expect(db.rows("transactions")[0]).toMatchObject({
      total: 528,
      price: 52.8,
      price_native: 55,
      fx_source: "broker",
      native_currency: "USD",
    });
    // Realizado: 230,40 − 4 × 52,80 = 19,20.
    expect(db.rows("assets")[0]).toMatchObject({ quantity: 6, status: "open" });
    expect(db.rows("assets")[0]!["realized_pl"]).toBeCloseTo(19.2);
    expect(db.rows("assets")[0]!["invested_amount"]).toBeCloseTo(316.8);
    expect(db.rows("dividends")[0]).toMatchObject({
      gross_amount: 2.53,
      tax_amount: 0.38,
      payment_date: "2025-03-14",
      payment_date_estimated: false,
      source: "xtb",
    });
    expect(db.rows("dividends")[0]!["net_amount"]).toBeCloseTo(2.15);
  });

  it("importar o mesmo extrato duas vezes não duplica nada", async () => {
    const db = newDb();
    await callFn(commitXtbImport, statement([BUY, SELL, DIV, TAX]), db);
    const before = structuredClone(db.tables);
    const again = await callFn(commitXtbImport, statement([BUY, SELL, DIV, TAX]), db);
    expect(again.summary).toMatchObject({ insert: 0, duplicate: 2, dividend_duplicate: 1 });
    expect(db.tables).toEqual(before);
  });

  it("a compra registada à mão é conciliada (fica uma só, com o valor do extrato)", async () => {
    const manual = {
      id: "m1",
      user_id: TEST_USER,
      asset_id: O,
      type: "buy",
      quantity: 10,
      price: 50,
      price_native: 55,
      fee: 0,
      fx_rate: 0.91,
      traded_at: "2025-01-02",
      created_at: "2025-01-02T10:00:00Z",
      source: "manual",
      source_event_id: null,
    };
    const db = newDb({ transactions: [manual] });
    await callFn(commitXtbImport, statement([BUY]), db);
    expect(db.rows("transactions")).toHaveLength(1);
    expect(db.rows("transactions")[0]).toMatchObject({ id: "m1", total: 528, source: "xtb" });
    expect(db.rows("assets")[0]!["invested_amount"]).toBeCloseTo(528);
  });

  it("o pagamento do extrato substitui a estimativa do Yahoo, sem segundo registo", async () => {
    const estimate = {
      id: "d1",
      user_id: TEST_USER,
      asset_id: O,
      source: "yahoo",
      source_event_id: "yahoo:O:2025-03-03",
      ex_date: "2025-03-03",
      payment_date: "2025-03-17",
      payment_date_estimated: true,
      gross_amount: 2.4,
    };
    const db = newDb({ dividends: [estimate] });
    await callFn(commitXtbImport, statement([BUY, DIV, TAX]), db);
    expect(db.rows("dividends")).toHaveLength(1);
    expect(db.rows("dividends")[0]).toMatchObject({
      id: "d1",
      ex_date: "2025-03-03",
      payment_date: "2025-03-14",
      payment_date_estimated: false,
      gross_amount: 2.53,
      source: "xtb",
    });
  });

  it("uma conta em dólares é convertida ao câmbio de cada dia", async () => {
    getRateOnDate.mockImplementation(async (_: string, date: string) =>
      date === "2025-01-02" ? 0.9 : 0.8,
    );
    const db = newDb();
    const usd = [
      { ...BUY, amount: -550 },
      { ...SELL, amount: 240 },
    ];
    await callFn(commitXtbImport, statement(usd, "USD"), db);
    expect(db.rows("transactions").map((t) => [t["fx_source"], t["total"]])).toEqual([
      ["historical", 495],
      ["historical", 192],
    ]);
  });

  it("uma venda sem compras que a cubram é bloqueada e não grava", async () => {
    const db = newDb();
    const r = await callFn(commitXtbImport, statement([SELL]), db);
    expect(r.blocked).toHaveLength(1);
    expect(db.rows("transactions")).toHaveLength(0);
  });

  it("a pré-visualização nunca grava", async () => {
    const db = newDb();
    const before = structuredClone(db.tables);
    const r = await callFn(previewXtbImport, statement([BUY, SELL, DIV, TAX]), db);
    expect(r.plan.summary).toMatchObject({ insert: 2, dividend_insert: 1 });
    expect(db.tables).toEqual(before);
  });
});
