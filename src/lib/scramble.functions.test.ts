import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSupabase, type FakeRow } from "./test-support/fake-supabase";
import { callFn, TEST_USER } from "./test-support/server-fn";

vi.mock(
  "@tanstack/react-start",
  async () => (await import("./test-support/server-fn")).reactStartMock,
);
vi.mock("@/integrations/supabase/auth-middleware-external", () => ({ requireSupabaseAuth: {} }));

import { commitScrambleImport } from "./scramble.functions";

const HOLDER = ["Titular da conta,Investidor Teste", "Período,01.01.2026 – 31.03.2026", ""];
const cashCsv = (rows: string[]) =>
  ["Movimentos de caixa", ...HOLDER, "Data,Tipo,Descrição,Montante (€),Saldo (€)", ...rows].join(
    "\r\n",
  );
const JAN = "05.01.2026,Depósito do investidor,Recarga de fundos,100.00,100.00";
const FEB = "05.02.2026,Juros recebidos,Taxa de sucesso do investidor recebida,1.50,101.50";
const MAR = "05.03.2026,Depósito do investidor,Recarga de fundos,50.00,151.50";

const old = (occurred_on: string, amount: number): FakeRow => ({
  id: `antigo-${occurred_on}`,
  user_id: TEST_USER,
  asset_id: "s1",
  occurred_on,
  seq: 1,
  type: "deposit",
  label: "Depósito do investidor",
  description: "",
  amount,
  balance: amount,
  created_at: "2025-12-31T00:00:00.000Z",
});

const newDb = (cash: FakeRow[] = []) =>
  new FakeSupabase({
    assets: [
      { id: "s1", user_id: TEST_USER, class: "p2p", name: "Scramble", p2p_group: "A" },
    ] as FakeRow[],
    p2p_cash_movements: cash,
    p2p_round_movements: [],
  });

const amounts = (db: FakeSupabase) =>
  [...db.rows("p2p_cash_movements")]
    .sort((a, b) => String(a["occurred_on"]).localeCompare(String(b["occurred_on"])))
    .map((r) => [r["occurred_on"], r["amount"]]);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("importar o relatório da Scramble", () => {
  it("o investido é o que foi depositado: os juros não contam como capital", async () => {
    const db = newDb();
    await callFn(commitScrambleImport, { csv: cashCsv([MAR, FEB, JAN]) }, db);
    expect(db.rows("assets")[0]).toMatchObject({ invested_amount: 150, status: "open" });
    expect(db.rows("assets")[0]!["current_value"]).toBeCloseTo(151.5);
  });

  it("repetir o mesmo ficheiro não duplica movimentos", async () => {
    const db = newDb();
    await callFn(commitScrambleImport, { csv: cashCsv([MAR, FEB, JAN]) }, db);
    await callFn(commitScrambleImport, { csv: cashCsv([MAR, FEB, JAN]) }, db);
    expect(amounts(db)).toEqual([
      ["2026-01-05", 100],
      ["2026-02-05", 1.5],
      ["2026-03-05", 50],
    ]);
  });

  it("só substitui o período do ficheiro", async () => {
    const db = newDb([old("2025-12-01", 70), old("2026-01-20", 999)]);
    await callFn(commitScrambleImport, { csv: cashCsv([JAN]) }, db);
    expect(amounts(db)).toEqual([
      ["2025-12-01", 70],
      ["2026-01-05", 100],
    ]);
  });

  it("um ficheiro ilegível não apaga o que já existe", async () => {
    const db = newDb([old("2026-01-20", 100)]);
    await expect(callFn(commitScrambleImport, { csv: "qualquer coisa" }, db)).rejects.toThrow();
    expect(amounts(db)).toEqual([["2026-01-20", 100]]);
  });
});
