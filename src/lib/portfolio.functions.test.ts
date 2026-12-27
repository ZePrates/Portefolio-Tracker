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

import {
  buyAsset,
  deleteTransaction,
  previewSale,
  sellAsset,
  updateAsset,
  updateTransaction,
} from "./portfolio.functions";

const ASSET = "00000000-0000-4000-8000-0000000000a1";

const asset = (over: FakeRow = {}): FakeRow => ({
  id: ASSET,
  user_id: TEST_USER,
  class: "acao_dividendo",
  name: "Empresa Teste",
  native_currency: "EUR",
  quantity: 0,
  average_price: 0,
  invested_amount: 0,
  current_price: 20,
  current_price_native: 20,
  current_value: 0,
  fx_rate: 1,
  status: "open",
  ...over,
});

const newDb = (over: FakeRow = {}) =>
  new FakeSupabase({ assets: [asset(over)], transactions: [], asset_expenses: [] });

const position = (db: FakeSupabase) => db.rows("assets")[0]!;
const txs = (db: FakeSupabase) => db.rows("transactions");

const trade = (over: FakeRow = {}) => ({
  assetId: ASSET,
  quantity: 10,
  price_native: 10,
  fee_native: 0,
  traded_at: "2025-01-10",
  ...over,
});

beforeEach(() => {
  getRateOnDate.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("compras", () => {
  it("usa o câmbio da data da compra, não o de hoje, e guarda-o no movimento", async () => {
    getRateOnDate.mockResolvedValue(0.8);
    const db = newDb({ native_currency: "USD", fx_rate: 0.95, current_price: 19 });
    await callFn(buyAsset, trade({ fee_native: 5 }), db);

    expect(getRateOnDate).toHaveBeenCalledWith("USD", "2025-01-10", expect.any(Map));
    expect(txs(db)[0]).toMatchObject({
      price: 8,
      price_native: 10,
      fee: 4,
      fx_rate: 0.8,
      fx_source: "historical",
      total: 84,
    });
    // Custo com comissão, valor à cotação atual, preço médio nativo ao câmbio da compra.
    expect(position(db)).toMatchObject({ quantity: 10, invested_amount: 84, current_value: 190 });
    expect(position(db)["average_price"]).toBeCloseTo(8.4);
    expect(position(db)["purchase_price_native"]).toBeCloseTo(10.5);
  });

  it("o câmbio do extrato passa à frente e não vai à rede", async () => {
    const db = newDb({ native_currency: "USD", fx_rate: 0.95 });
    await callFn(buyAsset, trade({ fx_rate: 0.9 }), db);
    expect(getRateOnDate).not.toHaveBeenCalled();
    expect(txs(db)[0]).toMatchObject({ fx_rate: 0.9, fx_source: "manual", total: 90 });
  });

  it("recusa datas futuras e quantidades não positivas sem gravar nada", async () => {
    const db = newDb();
    await expect(callFn(buyAsset, trade({ traded_at: "2999-01-01" }), db)).rejects.toThrow();
    await expect(callFn(buyAsset, trade({ quantity: 0 }), db)).rejects.toThrow();
    expect(txs(db)).toHaveLength(0);
  });

  it("se o recálculo falhar, o movimento não fica gravado", async () => {
    const db = newDb();
    db.failNext("assets", "update");
    await expect(callFn(buyAsset, trade(), db)).rejects.toThrow();
    expect(txs(db)).toHaveLength(0);
    expect(position(db)["quantity"]).toBe(0);
  });
});

describe("vendas", () => {
  const withTwoLots = async () => {
    const db = newDb();
    await callFn(buyAsset, trade({ price_native: 10 }), db);
    await callFn(buyAsset, trade({ price_native: 20, traded_at: "2025-06-10" }), db);
    return db;
  };

  it("consome os lotes mais antigos e desconta a comissão no ganho", async () => {
    const db = await withTwoLots();
    const sale = trade({ quantity: 15, price_native: 30, fee_native: 5, traded_at: "2025-09-01" });
    const r = await callFn(sellAsset, sale, db);
    // Custo FIFO: 10 × 10 + 5 × 20 = 200; receita líquida: 15 × 30 − 5 = 445.
    expect(r).toMatchObject({ quantity: 5, closed: false, costBasis: 200, realizedPL: 245 });
    expect(position(db)).toMatchObject({ quantity: 5, invested_amount: 100, realized_pl: 245 });
    expect(txs(db).find((t) => t["type"] === "sell")).toMatchObject({
      realized_pl: 245,
      total: 445,
    });
  });

  it("a pré-visualização dá o mesmo resultado que a venda e não grava", async () => {
    const db = await withTwoLots();
    const sale = trade({ quantity: 15, price_native: 30, fee_native: 5, traded_at: "2025-09-01" });
    const preview = await callFn(previewSale, sale, db);
    expect(txs(db)).toHaveLength(2);
    const r = await callFn(sellAsset, sale, db);
    expect(preview).toMatchObject({ realizedPL: r.realizedPL, costBasis: r.costBasis });
  });

  it("não vende o que ainda não se detinha nessa data, mesmo que hoje haja que chegue", async () => {
    const db = await withTwoLots();
    const early = trade({ quantity: 12, price_native: 30, traded_at: "2025-03-01" });
    await expect(callFn(sellAsset, early, db)).rejects.toThrow(/só detinhas 10/);
    expect(txs(db)).toHaveLength(2);
  });

  it("vender tudo fecha a posição com a data da última venda", async () => {
    const db = await withTwoLots();
    await callFn(sellAsset, trade({ quantity: 20, traded_at: "2025-09-01" }), db);
    expect(position(db)).toMatchObject({
      status: "closed",
      closed_at: "2025-09-01",
      quantity: 0,
      invested_amount: 0,
      current_value: 0,
      realized_pl: -100,
    });
  });
});

describe("editar e apagar movimentos", () => {
  it("mantém o câmbio gravado quando só muda a quantidade", async () => {
    getRateOnDate.mockResolvedValue(0.8);
    const db = newDb({ native_currency: "USD", fx_rate: 0.95 });
    await callFn(buyAsset, trade(), db);
    getRateOnDate.mockResolvedValue(0.5);
    const id = txs(db)[0]!["id"];
    const edit = { id, quantity: 20, price_native: 10, traded_at: "2025-01-10" };
    await callFn(updateTransaction, edit, db);
    expect(txs(db)[0]).toMatchObject({ fx_rate: 0.8, total: 160 });
    expect(position(db)).toMatchObject({ quantity: 20, invested_amount: 160 });
  });

  it("volta a pôr os valores anteriores se o recálculo falhar", async () => {
    const db = newDb();
    await callFn(buyAsset, trade(), db);
    const before = structuredClone(txs(db)[0]);
    db.failNext("assets", "update");
    const edit = { id: before!["id"], quantity: 99, price_native: 1, traded_at: "2025-01-11" };
    await expect(callFn(updateTransaction, edit, db)).rejects.toThrow();
    expect(txs(db)[0]).toEqual(before);
  });

  it("numa compra de metal, a taxa de ágio acompanha a comissão editada", async () => {
    const db = newDb({ class: "metal" });
    await callFn(buyAsset, trade({ fee_native: 19, premium_rate: 0.19 }), db);
    const edit = {
      id: txs(db)[0]!["id"],
      quantity: 10,
      price_native: 10,
      fee_native: 9,
      traded_at: "2025-01-10",
    };
    await callFn(updateTransaction, edit, db);
    expect(txs(db)[0]!["premium_rate"]).toBeCloseTo(0.09, 9);
  });

  it("recusa apagar uma compra de que depende uma venda posterior", async () => {
    const db = newDb();
    await callFn(buyAsset, trade(), db);
    await callFn(sellAsset, trade({ quantity: 4, traded_at: "2025-02-01" }), db);
    const buy = txs(db).find((t) => t["type"] === "buy")!;
    await expect(callFn(deleteTransaction, { id: buy["id"] }, db)).rejects.toThrow(/inválido/);
    expect(txs(db)).toHaveLength(2);
  });

  it("apagar a venda repõe a posição", async () => {
    const db = newDb();
    await callFn(buyAsset, trade(), db);
    await callFn(sellAsset, trade({ price_native: 15, traded_at: "2025-02-01" }), db);
    expect(position(db)["status"]).toBe("closed");
    const sale = txs(db).find((t) => t["type"] === "sell")!;
    await callFn(deleteTransaction, { id: sale["id"] }, db);
    expect(position(db)).toMatchObject({
      status: "open",
      closed_at: null,
      quantity: 10,
      invested_amount: 100,
      realized_pl: 0,
    });
  });
});

describe("editar o ativo", () => {
  it("só muda os campos enviados: os omitidos não voltam ao valor por omissão", async () => {
    const before = {
      quantity: 5,
      invested_amount: 50,
      current_value: 60,
      notes: "guardar",
      ticker: "ABC",
      withholding_rate: 0.15,
    };
    const db = newDb(before);
    await callFn(updateAsset, { id: ASSET, patch: { name: "Nome novo" } }, db);
    expect(position(db)).toMatchObject({ ...before, name: "Nome novo" });
    // Um null enviado de propósito continua a limpar o campo.
    await callFn(updateAsset, { id: ASSET, patch: { notes: null } }, db);
    expect(position(db)).toMatchObject({ ...before, notes: null });
  });

  it("com movimentos, a quantidade e o custo do formulário são ignorados", async () => {
    const db = newDb();
    await callFn(buyAsset, trade(), db);
    const patch = { name: "Nome novo", quantity: 999, invested_amount: 1, average_price: 1 };
    await callFn(updateAsset, { id: ASSET, patch }, db);
    expect(position(db)).toMatchObject({
      name: "Nome novo",
      quantity: 10,
      invested_amount: 100,
      average_price: 10,
    });
  });
});
