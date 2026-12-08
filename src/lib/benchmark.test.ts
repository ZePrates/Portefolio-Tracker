import { describe, expect, it } from "vitest";
import { benchmarkComparison, SP500_ANNUAL_RETURN_PCT } from "@/lib/benchmark";
import type { PerfTransaction } from "@/lib/performance";
import type { Asset } from "@/lib/portfolio-types";
import type { DividendRecord } from "@/lib/dividends";

const asset = (p: Partial<Asset> & { id: string }): Asset =>
  ({
    user_id: "u",
    class: "etf",
    ticker: null,
    isin: null,
    name: p.id,
    quantity: 0,
    average_price: 0,
    current_price: 0,
    invested_amount: 0,
    current_value: 0,
    status: "open",
    ...p,
  }) as Asset;

const buy = (asset_id: string, traded_at: string, amount: number): PerfTransaction => ({
  asset_id,
  type: "buy",
  traded_at,
  quantity: 1,
  price: amount,
  fee: 0,
});

describe("benchmarkComparison", () => {
  it("sem movimentos → null", () => {
    expect(benchmarkComparison([], [], [], "2026-10-14")).toBeNull();
  });

  it("um aporte de 1000 € cresce 10,56 % num ano", () => {
    const c = benchmarkComparison(
      [asset({ id: "a", quantity: 1, current_price: 1200 })],
      [buy("a", "2025-01-01", 1000)],
      [],
      "2026-01-01",
    )!;
    expect(c.annualReturnPct).toBe(SP500_ANNUAL_RETURN_PCT);
    expect(c.benchmark).toBeCloseTo(1000 * 1.1056, 6);
    expect(c.invested).toBe(1000);
    expect(c.portfolio).toBe(1200);
    expect(c.difference).toBeCloseTo(1200 - 1105.6, 6);
    expect(c.differencePct).toBeCloseTo(((1200 - 1105.6) / 1105.6) * 100, 6);
  });

  it("série mensal até hoje, com o último ponto igual ao total", () => {
    const c = benchmarkComparison(
      [asset({ id: "a", quantity: 1, current_price: 3000 })],
      [buy("a", "2026-01-15", 1000), buy("a", "2026-03-10", 2000)],
      [],
      "2026-04-20",
    )!;
    expect(c.series.map((p) => p.date)).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-20",
    ]);
    expect(c.series.map((p) => p.invested)).toEqual([1000, 1000, 3000, 3000]);
    expect(c.series.at(-1)!.benchmark).toBeCloseTo(c.benchmark, 9);
    const expected = 1000 * Math.pow(1.1056, 95 / 365) + 2000 * Math.pow(1.1056, 41 / 365);
    expect(c.benchmark).toBeCloseTo(expected, 6);
  });

  it("vendas retiram o mesmo dinheiro do benchmark", () => {
    const c = benchmarkComparison(
      [asset({ id: "a", quantity: 0 })],
      [
        buy("a", "2025-01-01", 1000),
        { asset_id: "a", type: "sell", traded_at: "2026-01-01", quantity: 1, price: 1105.6 },
      ],
      [],
      "2026-01-01",
    )!;
    expect(c.benchmark).toBeCloseTo(0, 6);
    expect(c.invested).toBeCloseTo(-105.6, 6);
  });

  it("só conta ativos e dividendos com movimentos no ledger", () => {
    const divs: DividendRecord[] = [
      {
        asset_id: "a",
        asset_name: "A",
        amount: 50,
        net_amount: 40,
        paid_at: "2025-06-01",
        status: "received",
      },
      { asset_id: "p2p", asset_name: "P2P", amount: 99, paid_at: "2025-06-01", status: "received" },
    ];
    const c = benchmarkComparison(
      [
        asset({ id: "a", quantity: 1, current_price: 1100 }),
        asset({ id: "p2p", class: "p2p", current_value: 5000, invested_amount: 5000 }),
      ],
      [buy("a", "2025-01-01", 1000)],
      divs,
      "2026-01-01",
    )!;
    expect(c.portfolioValue).toBe(1100);
    expect(c.dividends).toBe(40);
    expect(c.portfolio).toBe(1140);
  });
});

describe("benchmarkComparison — linha da carteira", () => {
  it("usa a última fotografia de cada mês das classes com movimentos, mais dividendos", () => {
    const snaps = [
      { snapshotDate: "2026-01-20", scope: "total", marketValue: 9999 },
      { snapshotDate: "2026-01-20", scope: "class:etf", marketValue: 1000 },
      { snapshotDate: "2026-01-20", scope: "class:p2p", marketValue: 8999 },
      { snapshotDate: "2026-01-28", scope: "total", marketValue: 9999 },
      { snapshotDate: "2026-01-28", scope: "class:etf", marketValue: 1050 },
      // Histórico importado só de ETFs (sem "total") fica de fora.
      { snapshotDate: "2026-02-15", scope: "class:etf", marketValue: 1100 },
    ];
    const divs: DividendRecord[] = [
      { asset_id: "a", asset_name: "A", amount: 10, paid_at: "2026-01-25", status: "received" },
    ];
    const c = benchmarkComparison(
      [asset({ id: "a", quantity: 1, current_price: 1200 })],
      [buy("a", "2026-01-10", 1000)],
      divs,
      "2026-03-05",
      snaps,
    )!;
    expect(c.series.map((p) => p.portfolio)).toEqual([1060, null, 1210]);
  });
});

describe("benchmarkComparison — cotações reais", () => {
  const prices = [
    { date: "2026-01-09", value: 100 },
    { date: "2026-01-30", value: 90 },
    { date: "2026-02-27", value: 120 },
    { date: "2026-03-04", value: 110 },
  ];

  it("cada aporte compra unidades ao último fecho até essa data", () => {
    const c = benchmarkComparison(
      [asset({ id: "a", quantity: 1, current_price: 2000 })],
      // 1000 € a 100 → 10 un.; 900 € a 90 (fecho de 30/jan) → 10 un.
      [buy("a", "2026-01-10", 1000), buy("a", "2026-02-02", 900)],
      [],
      "2026-03-05",
      [],
      "total",
      prices,
    )!;
    expect(c.source).toBe("market");
    expect(c.series.map((p) => p.benchmark)).toEqual([900, 2400, 2200]);
    expect(c.benchmark).toBe(2200);
    expect(c.invested).toBe(1900);
  });

  it("vendas retiram unidades ao fecho do dia", () => {
    const c = benchmarkComparison(
      [asset({ id: "a", quantity: 0 })],
      [
        buy("a", "2026-01-10", 1000),
        { asset_id: "a", type: "sell", traded_at: "2026-02-27", quantity: 1, price: 600 },
      ],
      [],
      "2026-03-05",
      [],
      "total",
      prices,
    )!;
    // 10 un. − 600/120 = 5 un. × 110
    expect(c.benchmark).toBeCloseTo(550, 9);
  });

  it("sem fecho até ao primeiro movimento → retorno fixo", () => {
    const c = benchmarkComparison(
      [asset({ id: "a", quantity: 1, current_price: 1200 })],
      [buy("a", "2026-01-05", 1000)],
      [],
      "2026-03-05",
      [],
      "total",
      prices,
    )!;
    expect(c.source).toBe("fixed");
    expect(c.benchmark).toBeCloseTo(1000 * Math.pow(1.1056, 59 / 365), 6);
  });
});

describe("benchmarkComparison — só ETFs", () => {
  it("filtra ativos/movimentos a ETFs e usa o histórico importado de class:etf", () => {
    const c = benchmarkComparison(
      [
        asset({ id: "etf", quantity: 1, current_price: 1300 }),
        asset({ id: "acao", class: "acao_crescimento", quantity: 1, current_price: 999 }),
      ],
      [buy("etf", "2026-01-10", 1000), buy("acao", "2026-01-10", 500)],
      [],
      "2026-03-05",
      [{ snapshotDate: "2026-02-19", scope: "class:etf", marketValue: 1150 }],
      "etf",
    )!;
    expect(c.invested).toBe(1000);
    expect(c.portfolio).toBe(1300);
    expect(c.series.map((p) => p.portfolio)).toEqual([null, 1150, 1300]);
  });

  it("sem ETFs → null", () => {
    expect(
      benchmarkComparison(
        [asset({ id: "acao", class: "acao_crescimento" })],
        [buy("acao", "2026-01-10", 500)],
        [],
        "2026-03-05",
        [],
        "etf",
      ),
    ).toBeNull();
  });
});
