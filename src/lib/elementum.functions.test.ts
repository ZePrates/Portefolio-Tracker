import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSupabase, type FakeRow } from "./test-support/fake-supabase";
import { callFn, TEST_USER } from "./test-support/server-fn";
import { elementumText, move } from "./test-support/elementum-text";

vi.mock(
  "@tanstack/react-start",
  async () => (await import("./test-support/server-fn")).reactStartMock,
);
vi.mock("@/integrations/supabase/auth-middleware-external", () => ({ requireSupabaseAuth: {} }));
const { takeSnapshot } = vi.hoisted(() => ({ takeSnapshot: vi.fn() }));
vi.mock("@/lib/snapshots.functions", () => ({ takeSnapshot }));

import { commitElementumImport, previewElementumImport } from "./elementum.functions";

const AG = "00000000-0000-4000-8000-0000000000a1";
const newDb = (asset: FakeRow = {}) =>
  new FakeSupabase({
    assets: [
      {
        id: AG,
        user_id: TEST_USER,
        class: "metal",
        name: "Prata Teste",
        metal_type: "Prata",
        custodian: "Elementum",
        vault_ref: "9999-CH999",
        native_currency: "EUR",
        current_price: 1.8,
        fx_rate: 1,
        status: "open",
        ...asset,
      },
    ],
    transactions: [],
    asset_expenses: [],
  });

const FEE = move("10.03.2026", "Fatura- Taxa de armazenamento", "2,00", "2,000", "-1,00", "99,00");
const BUY = move(
  "24.02.2026",
  "Compra de prata (Ágio*25%)",
  "200,00",
  "2,000",
  "+ 100,00",
  "100,00",
);
const files = (...texts: string[]) => ({
  files: texts.map((text, i) => ({ name: `p${i}.pdf`, text })),
});
const STATEMENT = files(elementumText("99,00", [FEE, BUY]));

beforeEach(() => {
  takeSnapshot.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("importar o PDF da Elementum", () => {
  it("separa spot e ágio na compra e tira as gramas da taxa sem criar venda", async () => {
    const db = newDb();
    const res = await callFn(commitElementumImport, STATEMENT, db);
    expect(res).toEqual({ buys: 1, fees: 1, warning: null });
    // 200 € por 100 g com 25 % de ágio: spot 1,60 €/g e 40 € de ágio.
    const tx = db.rows("transactions")[0]!;
    expect(tx).toMatchObject({
      type: "buy",
      quantity: 100,
      total: 200,
      premium_rate: 0.25,
      source: "elementum",
      source_event_id: "elementum:9999-CH999:buy:2026-02-24",
    });
    expect(tx["price"]).toBeCloseTo(1.6);
    expect(tx["fee"]).toBeCloseTo(40);
    expect(db.rows("asset_expenses")[0]).toMatchObject({
      amount: 2,
      grams_deducted: 1,
      price_per_gram: 2,
      incurred_at: "2026-03-10",
    });
    expect(db.rows("assets")[0]!["quantity"]).toBeCloseTo(99);
    expect(db.rows("assets")[0]!["invested_amount"]).toBeCloseTo(200);
    expect(takeSnapshot).toHaveBeenCalledOnce();
  });

  it("repetir a importação não grava nada", async () => {
    const db = newDb();
    await callFn(commitElementumImport, STATEMENT, db);
    const before = structuredClone(db.tables);
    expect(await callFn(commitElementumImport, STATEMENT, db)).toMatchObject({ buys: 0, fees: 0 });
    expect(db.tables).toEqual(before);
  });

  it("a pré-visualização não grava e confere o saldo", async () => {
    const db = newDb();
    const res = await callFn(previewElementumImport, STATEMENT, db);
    expect(res.plans[0]!.balance).toEqual({ portal: 99, app: 99, ok: true });
    expect(db.rows("transactions")).toHaveLength(0);
  });

  it("se as taxas falharem, as compras também não ficam", async () => {
    const db = newDb();
    db.failNext("asset_expenses", "insert");
    await expect(callFn(commitElementumImport, STATEMENT, db)).rejects.toThrow();
    expect(db.rows("transactions")).toHaveLength(0);
    expect(db.rows("asset_expenses")).toHaveLength(0);
  });

  it("diz o que falta: compras antigas, depósito desconhecido, linhas fechadas, outro PDF", async () => {
    const errorsOf = async (text: string, asset: FakeRow = {}) =>
      (await callFn(previewElementumImport, files(text), newDb(asset))).errors[0];
    expect(await errorsOf(elementumText("99,00", [FEE]))).toContain("faltam compras anteriores");
    expect(await errorsOf(elementumText("99,00", [BUY]), { vault_ref: "1111-CH111" })).toContain(
      "Não há nenhum metal",
    );
    expect(await errorsOf(elementumText("99,00", ["+ 10.03.2026"]))).toContain("fechadas");
    expect(await errorsOf("Outro documento qualquer")).toContain("não é a página");
  });
});
