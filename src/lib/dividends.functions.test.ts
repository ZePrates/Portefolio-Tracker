import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSupabase, type FakeRow } from "./test-support/fake-supabase";
import { callFn, TEST_USER } from "./test-support/server-fn";

const { fetchYahoo } = vi.hoisted(() => ({ fetchYahoo: vi.fn() }));
vi.mock(
  "@tanstack/react-start",
  async () => (await import("./test-support/server-fn")).reactStartMock,
);
vi.mock("@/integrations/supabase/auth-middleware-external", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/yahoo.server", () => ({
  fetchYahoo,
  yahooSymbolFor: () => "TST",
  normalize: (q: { price: number; currency: string }) => ({ ...q, factor: 1 }),
  getRateOnDate: async () => 0.9,
  getRateToEUR: async () => 0.9,
}));

import { recalculateDividends, syncDividendsForAsset } from "./dividends.functions";

const ASSET = "00000000-0000-4000-8000-0000000000d1";

/** 10 ações desde janeiro; mais 10 em maio. */
const newDb = (dividends: FakeRow[] = []) =>
  new FakeSupabase({
    assets: [
      {
        id: ASSET,
        user_id: TEST_USER,
        class: "acao_dividendo",
        name: "Empresa Teste",
        ticker: "TST.US",
        isin: null,
        withholding_rate: null,
      },
    ],
    transactions: ["2025-01-10", "2025-05-10"].map((traded_at) => ({
      asset_id: ASSET,
      type: "buy",
      quantity: 10,
      traded_at,
      created_at: `${traded_at}T10:00:00Z`,
    })),
    dividends,
    asset_profiles: [],
  });

const byExDate = (db: FakeSupabase) =>
  [...db.rows("dividends")].sort((a, b) =>
    String(a["ex_date"]).localeCompare(String(b["ex_date"])),
  );

beforeEach(() => {
  fetchYahoo.mockResolvedValue({
    price: 50,
    currency: "USD",
    name: "Empresa Teste",
    dividends: [
      { date: "2024-12-10", amount: 1 }, // antes da primeira compra
      { date: "2025-03-10", amount: 1 },
      { date: "2025-06-10", amount: 1 },
    ],
  });
});

describe("sincronizar dividendos do Yahoo", () => {
  it("usa a quantidade detida em cada ex-date, o câmbio do dia e a retenção do país", async () => {
    const db = newDb();
    await callFn(syncDividendsForAsset, { assetId: ASSET }, db);
    const rows = byExDate(db);
    expect(rows.map((r) => [r["ex_date"], r["eligible_quantity"], r["tax_amount"]])).toEqual([
      ["2025-03-10", 10, 1.35], // 10 × 1 USD × 0,9 = 9 €; 15 % nos EUA
      ["2025-06-10", 20, 2.7],
    ]);
    expect(rows[0]).toMatchObject({ gross_amount: 9, payment_date_estimated: true });
    expect(rows[0]!["net_amount"]).toBeCloseTo(7.65);
  });

  it("repetir não duplica nem muda os valores", async () => {
    const db = newDb();
    await callFn(syncDividendsForAsset, { assetId: ASSET }, db);
    const before = structuredClone(db.rows("dividends"));
    const again = await callFn(syncDividendsForAsset, { assetId: ASSET }, db);
    expect(again.inserted).toBe(0);
    expect(db.rows("dividends")).toEqual(before);
  });

  it("nunca mexe num pagamento já confirmado pelo extrato", async () => {
    const confirmed = {
      id: "x1",
      asset_id: ASSET,
      asset_name: "Empresa Teste",
      source: "xtb",
      source_event_id: "xtb:1",
      ex_date: "2025-03-10",
      payment_date: "2025-03-28",
      payment_date_estimated: false,
      gross_amount: 8.88,
      tax_amount: 1.33,
      net_amount: 7.55,
      status: "received",
    };
    const db = newDb([confirmed]);
    await callFn(syncDividendsForAsset, { assetId: ASSET }, db);
    await callFn(recalculateDividends, undefined, db);
    expect(byExDate(db)).toHaveLength(2);
    expect(byExDate(db)[0]).toEqual(confirmed);
  });

  it("sem resposta do Yahoo os registos ficam como estavam", async () => {
    const db = newDb();
    await callFn(syncDividendsForAsset, { assetId: ASSET }, db);
    const before = structuredClone(db.rows("dividends"));
    fetchYahoo.mockResolvedValue(null);
    const r = await callFn(syncDividendsForAsset, { assetId: ASSET }, db);
    expect(r.status).toBe("unavailable");
    expect(db.rows("dividends")).toEqual(before);
  });
});

describe("recalcular dividendos", () => {
  it("corrige a quantidade depois de apagar uma compra", async () => {
    const db = newDb();
    await callFn(syncDividendsForAsset, { assetId: ASSET }, db);
    db.tables["transactions"]!.pop();
    await callFn(recalculateDividends, undefined, db);
    expect(byExDate(db)[1]).toMatchObject({ eligible_quantity: 10, gross_amount: 9 });
  });
});
