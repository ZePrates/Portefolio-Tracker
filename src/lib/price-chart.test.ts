import { describe, expect, it } from "vitest";
import {
  buildPriceChart,
  convertSeries,
  firstBuyDate,
  rangeStart,
  tradePriceIn,
} from "@/lib/price-chart";

const pts = [
  { date: "2026-01-02", value: 100 },
  { date: "2026-01-05", value: 102 },
  { date: "2026-01-06", value: 98 },
  { date: "2026-01-07", value: 110 },
];

describe("rangeStart", () => {
  it("recua meses e anos a partir de hoje", () => {
    expect(rangeStart("1M", "2026-12-17")).toBe("2026-11-17");
    expect(rangeStart("6M", "2026-12-17")).toBe("2026-06-17");
    expect(rangeStart("1A", "2026-12-17")).toBe("2025-12-17");
    expect(rangeStart("5A", "2026-12-17")).toBe("2021-12-17");
  });
  it("ajusta ao último dia do mês quando o dia não existe", () => {
    expect(rangeStart("1M", "2026-03-31")).toBe("2026-02-28");
  });
});

describe("buildPriceChart", () => {
  it("calcula a variação, mínimo e máximo do período", () => {
    const c = buildPriceChart({ points: pts, currency: "EUR" })!;
    expect(c.first).toBe(100);
    expect(c.last).toBe(110);
    expect(c.changePct).toBeCloseTo(10);
    expect(c.min).toBe(98);
    expect(c.max).toBe(110);
  });

  it("devolve null com menos de dois fechos", () => {
    expect(buildPriceChart({ points: pts.slice(0, 1), currency: "EUR" })).toBeNull();
  });

  it("põe compras de fim de semana no dia útil seguinte e ignora outra moeda", () => {
    const c = buildPriceChart({
      points: pts,
      currency: "EUR",
      trades: [
        {
          type: "buy",
          traded_at: "2026-01-03T10:00:00Z",
          quantity: 2,
          price_native: 101,
          native_currency: "EUR",
        },
        {
          type: "sell",
          traded_at: "2026-01-07",
          quantity: 1,
          price_native: 109,
          native_currency: "EUR",
        },
        {
          type: "buy",
          traded_at: "2026-01-06",
          quantity: 1,
          price_native: 90,
          native_currency: "USD",
        },
        {
          type: "buy",
          traded_at: "2025-12-01",
          quantity: 1,
          price_native: 80,
          native_currency: "EUR",
        },
      ],
    })!;
    expect(c.rows[1]?.buy).toBe(101);
    expect(c.rows[1]?.trades).toHaveLength(1);
    expect(c.rows[3]?.sell).toBe(109);
    expect(c.rows[2]?.buy).toBeUndefined();
    expect(c.buys).toBe(1);
    expect(c.sells).toBe(1);
  });

  it("marca ex-dates no fecho e só mostra o preço médio na mesma moeda", () => {
    const c = buildPriceChart({
      points: pts,
      currency: "USD",
      exDates: ["2026-01-06", "2026-01-06", "2027-01-01"],
      averagePrice: 95,
      averageCurrency: "EUR",
    })!;
    expect(c.rows[2]?.exDividend).toBe(98);
    expect(c.exDates).toBe(1);
    expect(c.averagePrice).toBeNull();
    const same = buildPriceChart({
      points: pts,
      currency: "usd",
      averagePrice: 95,
      averageCurrency: "USD",
    })!;
    expect(same.averagePrice).toBe(95);
  });
});

describe("intervalo Posição", () => {
  it("começa um mês antes da primeira compra", () => {
    expect(rangeStart("Posição", "2026-12-17", "2024-02-19")).toBe("2024-01-19");
  });
  it("sem compras equivale a 1A", () => {
    expect(rangeStart("Posição", "2026-12-17", null)).toBe("2025-12-17");
  });
  it("firstBuyDate ignora vendas", () => {
    expect(
      firstBuyDate([
        { type: "sell", traded_at: "2024-01-01" },
        { type: "buy", traded_at: "2025-05-08T10:00:00Z" },
        { type: "buy", traded_at: "2024-06-21" },
      ]),
    ).toBe("2024-06-21");
  });
  it("conta os movimentos anteriores ao gráfico", () => {
    const c = buildPriceChart({
      points: pts,
      currency: "EUR",
      trades: [
        {
          type: "buy",
          traded_at: "2025-06-01",
          quantity: 1,
          price_native: 90,
          native_currency: "EUR",
        },
      ],
    })!;
    expect(c.tradesBefore).toBe(1);
    expect(c.buys).toBe(0);
  });
});

describe("conversão para EUR", () => {
  it("usa o preço em EUR da corretora quando o gráfico está em EUR", () => {
    const t = {
      type: "buy",
      traded_at: "2025-06-04",
      quantity: 20,
      price_native: 18.691,
      native_currency: "USD",
      price: 16.4875,
    };
    expect(tradePriceIn(t, "EUR")).toBe(16.4875);
    expect(tradePriceIn(t, "USD")).toBe(18.691);
    expect(tradePriceIn({ ...t, native_currency: "EUR" }, "GBP")).toBeNull();
  });

  it("converte os fechos com o câmbio do dia ou o último até 7 dias antes", () => {
    const out = convertSeries(
      [
        { date: "2026-01-02", value: 10 },
        { date: "2026-01-05", value: 20 },
        { date: "2026-01-20", value: 30 },
      ],
      [
        { date: "2026-01-02", value: 0.9 },
        { date: "2026-01-03", value: 0.8 },
      ],
    );
    expect(out).toEqual([
      { date: "2026-01-02", value: 9 },
      { date: "2026-01-05", value: 16 },
    ]);
  });

  it("marca as compras em EUR num gráfico convertido", () => {
    const c = buildPriceChart({
      points: pts,
      currency: "EUR",
      trades: [
        {
          type: "buy",
          traded_at: "2026-01-05",
          quantity: 1,
          price_native: 120,
          native_currency: "USD",
          price: 101,
        },
      ],
    })!;
    expect(c.rows[1]?.buy).toBe(101);
  });
});
