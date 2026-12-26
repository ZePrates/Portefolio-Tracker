import { describe, expect, it } from "vitest";
import {
  failedSources,
  rebuildHistory,
  snapshotAtClose,
  type CloseAsset,
  type PriceHistory,
  type RebuildRow,
} from "@/lib/history-rebuild";
import { TROY_OUNCE_GRAMS } from "@/lib/prices";

const row = (rows: RebuildRow[], date: string, scope = "total") =>
  rows.find((r) => r.date === date && r.scope === scope);

const eur = (points: Array<[string, number]>): PriceHistory => ({
  currency: "EUR",
  factor: 1,
  points: points.map(([date, value]) => ({ date, value })),
});

describe("rebuildHistory", () => {
  it("avalia unidades ao fecho do dia e repete o último fecho no fim de semana", () => {
    const r = rebuildHistory({
      assets: [{ id: "a", class: "etf", name: "VWCE", symbol: "VWCE.DE" }],
      transactions: [
        {
          assetId: "a",
          type: "buy",
          date: "2026-10-09",
          quantity: 2,
          total: 200,
          realizedPl: null,
        },
      ],
      prices: new Map([
        [
          "VWCE.DE",
          eur([
            ["2026-10-09", 101],
            ["2026-10-12", 105],
          ]),
        ],
      ]),
      fx: new Map(),
      to: "2026-10-12",
    });
    expect(r.from).toBe("2026-10-09");
    expect(row(r.rows, "2026-10-09")).toEqual({
      date: "2026-10-09",
      scope: "total",
      invested: 200,
      value: 202,
    });
    expect(row(r.rows, "2026-10-11")?.value).toBe(202); // domingo
    expect(row(r.rows, "2026-10-12")?.value).toBe(210);
    expect(row(r.rows, "2026-10-12", "class:etf")?.value).toBe(210);
    expect(r.atCost).toEqual([]);
  });

  it("converte pelo câmbio do dia e aplica o factor dos cêntimos", () => {
    const r = rebuildHistory({
      assets: [
        { id: "u", class: "reit", name: "O", symbol: "O" },
        { id: "g", class: "etf", name: "GBX", symbol: "X.L" },
      ],
      transactions: [
        {
          assetId: "u",
          type: "buy",
          date: "2026-01-02",
          quantity: 10,
          total: 450,
          realizedPl: null,
        },
        { assetId: "g", type: "buy", date: "2026-01-02", quantity: 1, total: 11, realizedPl: null },
      ],
      prices: new Map([
        ["O", { currency: "USD", factor: 1, points: [{ date: "2026-01-02", value: 50 }] }],
        ["X.L", { currency: "GBP", factor: 0.01, points: [{ date: "2026-01-02", value: 1000 }] }],
      ]),
      fx: new Map([
        ["USD", [{ date: "2026-01-02", value: 0.9 }]],
        ["GBP", [{ date: "2026-01-02", value: 1.2 }]],
      ]),
      to: "2026-01-02",
    });
    expect(row(r.rows, "2026-01-02", "class:reit")?.value).toBe(450);
    expect(row(r.rows, "2026-01-02", "class:etf")?.value).toBe(12);
    expect(row(r.rows, "2026-01-02")?.value).toBe(462);
  });

  it("sem fecho histórico, avalia ao preço da última compra e avisa", () => {
    const r = rebuildHistory({
      assets: [{ id: "a", class: "etf", name: "Novo ETF", symbol: "NEW.DE" }],
      transactions: [
        { assetId: "a", type: "buy", date: "2026-03-01", quantity: 4, total: 40, realizedPl: null },
      ],
      prices: new Map([["NEW.DE", eur([["2026-03-03", 12]])]]),
      fx: new Map(),
      to: "2026-03-03",
    });
    expect(row(r.rows, "2026-03-01")?.value).toBe(40);
    expect(row(r.rows, "2026-03-03")?.value).toBe(48);
    expect(r.atCost).toEqual(["Novo ETF"]);
  });

  it("venda: tira as unidades e o custo (valor − mais-valia)", () => {
    const r = rebuildHistory({
      assets: [{ id: "a", class: "acao_crescimento", name: "X", symbol: "X" }],
      transactions: [
        {
          assetId: "a",
          type: "buy",
          date: "2026-01-01",
          quantity: 10,
          total: 100,
          realizedPl: null,
        },
        { assetId: "a", type: "sell", date: "2026-01-02", quantity: 4, total: 60, realizedPl: 20 },
      ],
      prices: new Map([["X", eur([["2026-01-01", 15]])]]),
      fx: new Map(),
      to: "2026-01-02",
    });
    expect(row(r.rows, "2026-01-02")).toMatchObject({ invested: 60, value: 90 });
  });

  it("metal: gramas menos taxas em gramas, ao preço de recompra", () => {
    const spotUsdOz = TROY_OUNCE_GRAMS * 2; // 2 USD/g
    const r = rebuildHistory({
      assets: [{ id: "m", class: "metal", name: "Prata", symbol: "SI=F", buybackDiscount: 0.03 }],
      transactions: [
        {
          assetId: "m",
          type: "buy",
          date: "2026-01-01",
          quantity: 100,
          total: 220,
          realizedPl: null,
        },
      ],
      gramDeductions: [{ assetId: "m", date: "2026-01-02", grams: 10 }],
      prices: new Map([
        [
          "SI=F",
          { currency: "USD", factor: 1, points: [{ date: "2026-01-01", value: spotUsdOz }] },
        ],
      ]),
      fx: new Map([["USD", [{ date: "2026-01-01", value: 0.5 }]]]),
      to: "2026-01-02",
    });
    // 100 g × 2 USD × 0,5 × 0,97 = 97; depois 90 g = 87,3. O investido não muda.
    expect(row(r.rows, "2026-01-01")).toMatchObject({ invested: 220, value: 97 });
    expect(row(r.rows, "2026-01-02")).toMatchObject({ invested: 220, value: 87.3 });
  });

  it("P2P: compras de créditos e reembolsos não mudam o valor; juros e bónus sim", () => {
    const r = rebuildHistory({
      assets: [{ id: "p", class: "p2p", name: "Scramble", symbol: null }],
      transactions: [],
      p2pCash: [
        { assetId: "p", date: "2026-04-07", type: "deposit", amount: 100 },
        { assetId: "p", date: "2026-04-17", type: "purchase", amount: -100 },
        { assetId: "p", date: "2026-05-05", type: "principal", amount: 6 },
        { assetId: "p", date: "2026-10-05", type: "interest", amount: 5.8 },
        { assetId: "p", date: "2026-10-05", type: "bonus_noncash", amount: 5 },
      ],
      prices: new Map(),
      fx: new Map(),
      to: "2026-10-05",
    });
    expect(r.from).toBe("2026-04-07");
    expect(row(r.rows, "2026-05-05", "class:p2p")).toMatchObject({ invested: 100, value: 100 });
    expect(row(r.rows, "2026-10-05", "class:p2p")).toMatchObject({ invested: 100, value: 110.8 });
  });

  it("sem movimentos não devolve linhas", () => {
    const r = rebuildHistory({
      assets: [],
      transactions: [],
      prices: new Map(),
      fx: new Map(),
      to: "2026-10-14",
    });
    expect(r.rows).toEqual([]);
    expect(r.from).toBeNull();
  });
});

describe("compra e venda no mesmo dia", () => {
  it("não deixa unidades fantasma, venham por que ordem vierem", () => {
    const day = { assetId: "a", date: "2026-01-02", quantity: 10 };
    const r = rebuildHistory({
      assets: [{ id: "a", class: "etf", name: "A", symbol: "A" }],
      transactions: [
        { ...day, type: "sell", total: 105, realizedPl: 5 },
        { ...day, type: "buy", total: 100, realizedPl: null },
      ],
      prices: new Map([["A", eur([["2026-01-02", 10.5]])]]),
      fx: new Map(),
      to: "2026-01-05",
    });
    // Antes: a venda corria primeiro, sobre zero, e as 10 unidades ficavam para sempre.
    expect(r.rows).toEqual([]);
  });
});

describe("snapshotAtClose", () => {
  const asset = (p: Partial<CloseAsset> & { id: string }): CloseAsset => ({
    class: "etf",
    name: p.id,
    symbol: null,
    quantity: 0,
    invested: 0,
    value: 0,
    unitPriceEur: 0,
    ...p,
  });
  const base = { transactions: [], gramDeductions: [], p2pCash: [], fx: new Map() };

  it("usa o que se detinha nesse dia e o fecho desse dia, não o preço de agora", () => {
    const rows = snapshotAtClose({
      ...base,
      // Agora: 15 unidades a 13 € (5 compradas já no dia seguinte).
      assets: [asset({ id: "a", quantity: 15, invested: 165, value: 195, unitPriceEur: 13 })],
      transactions: [
        {
          assetId: "a",
          type: "buy",
          date: "2026-12-01",
          quantity: 10,
          total: 100,
          realizedPl: null,
        },
        {
          assetId: "a",
          type: "buy",
          date: "2026-12-08",
          quantity: 5,
          total: 65,
          realizedPl: null,
        },
      ],
      closes: new Map([
        [
          "a",
          eur([
            ["2026-12-04", 11],
            ["2026-12-07", 12],
            ["2026-12-08", 13],
          ]),
        ],
      ]),
      date: "2026-12-07",
    });
    expect(row(rows, "2026-12-07")).toMatchObject({ invested: 100, value: 120 });
    expect(rows.every((r) => r.date === "2026-12-07")).toBe(true);
  });

  it("ao fim de semana vale o fecho de sexta", () => {
    const rows = snapshotAtClose({
      ...base,
      assets: [asset({ id: "a", quantity: 10, invested: 100, value: 130, unitPriceEur: 13 })],
      closes: new Map([["a", eur([["2026-12-04", 11]])]]),
      date: "2026-12-06",
    });
    expect(row(rows, "2026-12-06")).toMatchObject({ invested: 100, value: 110 });
  });

  it("moeda estrangeira, prata e P2P: câmbio do dia, gramas e extrato até ao dia", () => {
    const rows = snapshotAtClose({
      assets: [
        asset({ id: "us", class: "reit", quantity: 2, invested: 80, unitPriceEur: 99 }),
        asset({ id: "ag", class: "metal", buybackDiscount: 0.03, unitPriceEur: 5 }),
        asset({ id: "p", class: "p2p", invested: 700, value: 760 }),
      ],
      transactions: [
        {
          assetId: "ag",
          type: "buy",
          date: "2026-11-01",
          quantity: 100,
          total: 220,
          realizedPl: null,
        },
      ],
      gramDeductions: [
        { assetId: "ag", date: "2026-12-04", grams: 10 },
        { assetId: "ag", date: "2026-12-08", grams: 10 },
      ],
      p2pCash: [
        { assetId: "p", date: "2026-06-01", type: "deposit", amount: 600 },
        { assetId: "p", date: "2026-12-07", type: "interest", amount: 20 },
        { assetId: "p", date: "2026-12-08", type: "deposit", amount: 100 },
      ],
      closes: new Map([
        ["us", { currency: "USD", factor: 1, points: [{ date: "2026-12-07", value: 50 }] }],
        [
          "ag",
          {
            currency: "USD",
            factor: 1,
            points: [{ date: "2026-12-07", value: TROY_OUNCE_GRAMS * 2 }],
          },
        ],
      ]),
      fx: new Map([["USD", [{ date: "2026-12-07", value: 0.9 }]]]),
      date: "2026-12-07",
    });
    expect(row(rows, "2026-12-07", "class:reit")).toMatchObject({ invested: 80, value: 90 });
    // 90 g × 2 USD × 0,9 × 0,97 = 157,14
    expect(row(rows, "2026-12-07", "class:metal")).toMatchObject({ invested: 220, value: 157.14 });
    expect(row(rows, "2026-12-07", "class:p2p")).toMatchObject({ invested: 600, value: 620 });
    expect(row(rows, "2026-12-07")).toMatchObject({ invested: 900, value: 867.14 });
  });

  it("sem fecho ou sem câmbio, fica o preço atual e não o de compra", () => {
    const rows = snapshotAtClose({
      ...base,
      assets: [
        asset({ id: "manual", quantity: 10, invested: 100, unitPriceEur: 13 }),
        asset({ id: "us", quantity: 1, invested: 10, unitPriceEur: 45 }),
        asset({
          id: "ag",
          class: "metal",
          quantity: 10,
          invested: 20,
          unitPriceEur: 3,
          buybackDiscount: 0.03,
        }),
        asset({ id: "p", class: "p2p", invested: 100, value: 105 }),
      ],
      closes: new Map([
        ["us", { currency: "USD", factor: 1, points: [{ date: "2026-12-07", value: 50 }] }],
      ]),
      date: "2026-12-07",
    });
    expect(row(rows, "2026-12-07")).toMatchObject({ invested: 230, value: 310 });
    expect(row(rows, "2026-12-07", "class:p2p")).toMatchObject({ invested: 100, value: 105 });
  });
});

describe("failedSources", () => {
  const assets = [
    { id: "a", class: "etf", name: "AAA", symbol: "AAA" },
    { id: "b", class: "etf", name: "BBB", symbol: "BBB" },
    { id: "c", class: "etf", name: "CCC", symbol: "CCC" },
  ];

  it("acusa o que costuma existir e falhou; ignora o que nunca existiu", () => {
    const prices = new Map([["AAA", { ...eur([["2026-01-02", 1]]), currency: "USD" }]]);
    expect(failedSources({ assets, prices, fx: new Map(), served: new Set(["a", "b"]) })).toEqual([
      "BBB",
      "câmbio USD/EUR",
    ]);
    const fx = new Map([["USD", [{ date: "2026-01-02", value: 0.9 }]]]);
    expect(failedSources({ assets, prices, fx, served: new Set(["a"]) })).toEqual([]);
  });
});
