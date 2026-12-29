import { describe, expect, it } from "vitest";
import {
  elementumBuyEventId,
  mergeStatements,
  parseElementumNumber,
  parseElementumText,
  planElementumImport,
  type ElementumExisting,
} from "./elementum";
import { elementumText, move } from "./test-support/elementum-text";

const FEE = move("10.03.2026", "Fatura- Taxa de armazenamento", "2,00", "2,000", "-1,00", "599,00");
const BUY = move(
  "24.02.2026",
  "Compra de prata (Ágio*8.75%)",
  "200,00",
  "2,000",
  "+ 100,00",
  "600,00",
);
const INVOICE = move("01.03.2026", "Fatura – compra de prata", "200,00");
const PAYMENT = move("23.02.2026", "Pagamento recebido para a compra de prata", "200,00");

const existing = (over: Partial<ElementumExisting> = {}): ElementumExisting => ({
  buys: [{ id: "b0", date: "2026-01-08", grams: 500, amount: 1000 }],
  fees: [],
  gramsHeld: 500,
  lastDate: "2026-01-08",
  ...over,
});
const plan = (text: string, over: Partial<ElementumExisting> = {}, today = "2026-03-20") =>
  planElementumImport({
    statement: parseElementumText(text),
    asset: { id: "ag", name: "Prata" },
    existing: existing(over),
    today,
  });

describe("ler o PDF da Elementum", () => {
  it("números com milhares, sinal afastado e vazios", () => {
    expect(parseElementumNumber("+ 1.234,56")).toBe(1234.56);
    expect(parseElementumNumber("-1,64")).toBe(-1.64);
    expect(parseElementumNumber("−1,64")).toBe(-1.64);
    expect(parseElementumNumber("")).toBeNull();
    expect(parseElementumNumber("8.75")).toBeNull();
  });

  it("depósito, saldo, movimentos e linhas fechadas", () => {
    const s = parseElementumText(
      elementumText("599,00", [FEE, INVOICE, BUY, PAYMENT, "+ 08.01.2026"]),
    );
    expect(s).toMatchObject({
      depositRef: "9999-CH999",
      metal: "Prata",
      gramsHeld: 599,
      collapsed: ["2026-01-08"],
    });
    expect(s.rows.map((r) => [r.date, r.kind])).toEqual([
      ["2026-03-10", "storage"],
      ["2026-03-01", "info"],
      ["2026-02-24", "buy"],
      ["2026-02-23", "info"],
    ]);
    expect(s.rows[2]).toMatchObject({
      amount: 200,
      pricePerGram: 2,
      grams: 100,
      balance: 600,
      premiumRate: 0.0875,
    });
  });

  it("um movimento partido entre duas páginas continua inteiro", () => {
    const [head, ...fields] = BUY.split("\n");
    const broken = [head, "Copyright © Elementum Portugal, Lda 2026", "▲", "Data", "▼", ...fields];
    const s = parseElementumText(elementumText("600,00", [broken.join("\n")]));
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0]).toMatchObject({ kind: "buy", grams: 100 });
  });

  it("gramas ilegíveis não passam por linha sem gramas", () => {
    const s = parseElementumText(
      elementumText("600,00", [move("01.03.2026", "Fatura – compra", "10,00", "", "1?,00")]),
    );
    expect(s.rows[0]!.kind).toBe("unknown");
  });
});

describe("planear a importação", () => {
  it("compra e taxa novas entram e o saldo bate certo", () => {
    const p = plan(elementumText("599,00", [FEE, INVOICE, BUY, PAYMENT, "+ 08.01.2026"]));
    expect(p.summary).toEqual({ buys: 1, fees: 1, duplicate: 0, review: 0 });
    expect(p.ignored).toBe(2);
    expect(p.balance).toEqual({ portal: 599, app: 599, ok: true });
    // A linha fechada corresponde a uma compra já registada: não é preciso avisar.
    expect(p.collapsed).toEqual([]);
  });

  it("o que já foi registado à mão, mesmo com outra data próxima, não se repete", () => {
    const p = plan(elementumText("599,00", [FEE, BUY]), {
      buys: [{ id: "b1", date: "2026-02-26", grams: 100.01, amount: 200 }],
      fees: [{ id: "f1", date: "2026-03-10", grams: 1, amount: 2 }],
      gramsHeld: 599.01,
      lastDate: "2026-03-10",
    });
    expect(p.summary).toEqual({ buys: 0, fees: 0, duplicate: 2, review: 0 });
    expect(p.balance?.ok).toBe(true);
  });

  it("a mesma taxa em meses seguidos são dois movimentos", () => {
    const april = FEE.replace("10.03.2026", "10.04.2026");
    const p = plan(
      elementumText("598,00", [april, FEE]),
      { fees: [{ id: "f1", date: "2026-03-10", grams: 1, amount: 2 }] },
      "2026-04-20",
    );
    expect(p.summary).toMatchObject({ fees: 1, duplicate: 1 });
    expect(p.rows.find((r) => r.action === "insert")!.row.date).toBe("2026-04-10");
  });

  it("registo do mesmo dia com outros valores fica para rever", () => {
    const p = plan(elementumText("600,00", [BUY]), {
      buys: [{ id: "b1", date: "2026-02-24", grams: 90, amount: 200 }],
    });
    expect(p.summary).toMatchObject({ buys: 0, review: 1 });
  });

  it("não grava linhas mal lidas, sem ágio, no futuro ou desconhecidas", () => {
    const p = plan(
      elementumText("600,00", [
        move("24.02.2026", "Compra de prata (Ágio*8.75%)", "200,00", "2,000", "+ 10,00", "600,00"),
        move("10.02.2026", "Compra de prata", "200,00", "2,000", "+ 100,00", "600,00"),
        move("24.12.2026", "Compra de prata (Ágio*8.75%)", "200,00", "2,000", "+ 100,00", "600,00"),
        move("20.01.2026", "Venda de prata", "200,00", "2,000", "-100,00", "600,00"),
      ]),
    );
    expect(p.summary).toEqual({ buys: 0, fees: 0, duplicate: 0, review: 4 });
  });

  it("avisa quando falta um movimento e diz que linhas estavam fechadas", () => {
    const p = plan(elementumText("650,00", [FEE, BUY, "+ 08.02.2026"]));
    expect(p.balance).toMatchObject({ portal: 650, app: 599, ok: false });
    expect(p.collapsed).toEqual(["2026-02-08"]);
  });

  it("um PDF anterior ao último registo não serve para conferir o saldo", () => {
    expect(plan(elementumText("600,00", [BUY]), { lastDate: "2026-03-10" }).balance).toBeNull();
  });
});

describe("vários PDF do mesmo depósito", () => {
  it("junta as páginas sem repetir linhas e usa o saldo do mais recente", () => {
    const old = parseElementumText(elementumText("600,00", [BUY, "+ 08.01.2026"]));
    const recent = parseElementumText(elementumText("599,00", [FEE, BUY]));
    const s = mergeStatements([old, recent]);
    expect(s.rows).toHaveLength(2);
    expect(s.gramsHeld).toBe(599);
    expect(s.collapsed).toEqual(["2026-01-08"]);
  });
});

it("a segunda compra do mesmo dia tem outro identificador", () => {
  const taken = new Set<string>();
  expect(elementumBuyEventId("R", "2026-02-24", taken)).toBe("elementum:R:buy:2026-02-24");
  expect(elementumBuyEventId("R", "2026-02-24", taken)).toBe("elementum:R:buy:2026-02-24:2");
});
