import { describe, expect, it } from "vitest";
import {
  addDays,
  heatmapTiles,
  isolatedSpikes,
  priceTrend,
  priceTrends,
  storedSeries,
  syncFrom,
  type PriceTrend,
} from "@/lib/price-history";

describe("syncFrom", () => {
  it("sem fechos pede 400 dias; com fecho recente revê 5 dias; com o de hoje não pede", () => {
    expect(syncFrom(null, "2026-12-17")).toBe("2025-11-12");
    expect(syncFrom("2026-12-15", "2026-12-17")).toBe("2026-12-10");
    expect(syncFrom("2026-12-17", "2026-12-17")).toBeNull();
  });
  it("com lacuna de mais de 10 dias volta a pedir o histórico completo", () => {
    expect(syncFrom("2026-11-01", "2026-12-17")).toBe("2025-11-12");
  });
});

describe("priceTrend", () => {
  const rows = [
    { date: "2025-12-15", close: 50, currency: "EUR" },
    { date: "2026-11-16", close: 90, currency: "EUR" },
    { date: "2026-12-09", close: 95, currency: "EUR" },
    { date: "2026-12-16", close: 98, currency: "EUR" },
    { date: "2026-12-17", close: 100, currency: "EUR" },
  ];

  it("calcula 1D, 1S, 1M e 1A face ao último fecho até cada data", () => {
    const t = priceTrend("a", rows)!;
    expect(t.last).toBe(100);
    expect(t.change1d).toBeCloseTo((100 / 98 - 1) * 100);
    expect(t.change1w).toBeCloseTo((100 / 95 - 1) * 100);
    expect(t.change1m).toBeCloseTo((100 / 90 - 1) * 100);
    expect(t.change1y).toBeCloseTo(100);
    expect(t.spark).toEqual([50, 90, 95, 98, 100]);
  });

  it("sem histórico suficiente devolve null nas variações", () => {
    const t = priceTrend("a", [{ date: "2026-12-17", close: 10, currency: "EUR" }])!;
    expect(t.change1d).toBeNull();
    expect(t.change1y).toBeNull();
  });

  it("ignora fechos noutra moeda que não a do último", () => {
    const t = priceTrend("a", [
      { date: "2026-12-15", close: 1000, currency: "GBP" },
      { date: "2026-12-16", close: 10, currency: "EUR" },
      { date: "2026-12-17", close: 11, currency: "EUR" },
    ])!;
    expect(t.spark).toEqual([10, 11]);
    expect(t.change1d).toBeCloseTo(10);
  });

  it("agrupa por ativo e converte o close numérico", () => {
    const r = priceTrends([
      { asset_id: "x", price_date: "2026-12-16", close: "10", currency: "USD" },
      { asset_id: "x", price_date: "2026-12-17", close: "12", currency: "USD" },
      { asset_id: "y", price_date: "2026-12-17", close: 5, currency: "EUR" },
    ]);
    expect(Object.keys(r).sort()).toEqual(["x", "y"]);
    expect(r["x"]!.change1d).toBeCloseTo(20);
  });
});

describe("heatmapTiles", () => {
  const trend = (id: string, d: number | null, m: number | null): PriceTrend => ({
    assetId: id,
    currency: "EUR",
    lastDate: "2026-12-17",
    last: 1,
    spark: [],
    change1d: d,
    change1w: null,
    change1m: m,
    change1y: null,
  });

  it("ordena por valor, calcula pesos e satura a cor na escala do período", () => {
    const { tiles, missing } = heatmapTiles(
      [
        { id: "a", name: "A", ticker: "VWCE.DE", assetClass: "etf", value: 300 },
        { id: "b", name: "B", ticker: null, assetClass: "reit", value: 100 },
        { id: "p", name: "P2P", ticker: null, assetClass: "p2p", value: 50 },
        { id: "z", name: "Z", ticker: "Z", assetClass: "etf", value: 0 },
      ],
      { a: trend("a", 1.5, 20), b: trend("b", -6, null) },
      "1D",
    );
    expect(missing).toBe(1);
    expect(tiles.map((t) => t.id)).toEqual(["a", "b"]);
    expect(tiles[0]).toMatchObject({ label: "VWCE", weight: 75, change: 1.5, intensity: 0.5 });
    expect(tiles[1]).toMatchObject({ label: "B", intensity: -1 });
  });

  it("usa a variação do período escolhido; sem dado a intensidade é 0", () => {
    const { tiles } = heatmapTiles(
      [{ id: "b", name: "B", ticker: "B", assetClass: "reit", value: 10 }],
      { b: trend("b", -6, null) },
      "1M",
    );
    expect(tiles[0]).toMatchObject({ change: null, intensity: 0 });
  });
});

describe("storedSeries", () => {
  const row = (price_date: string, close: number, currency = "EUR") => ({
    price_date,
    close,
    currency,
  });

  it("usa os fechos guardados quando cobrem o intervalo e estão atualizados", () => {
    const r = storedSeries(
      [row("2025-12-19", 10), row("2026-06-01", 12), row("2026-12-17", 15), row("2025-11-20", 9)],
      "2025-12-17",
      "2026-12-18",
    );
    expect(r?.currency).toBe("EUR");
    expect(r?.points.map((p) => p.date)).toEqual(["2025-12-19", "2026-06-01", "2026-12-17"]);
  });

  it("devolve null se o intervalo começa antes do guardado ou se o último fecho é antigo", () => {
    expect(
      storedSeries([row("2025-11-13", 9), row("2026-12-17", 15)], "2021-12-18", "2026-12-18"),
    ).toBeNull();
    expect(
      storedSeries([row("2026-11-20", 9), row("2026-12-01", 15)], "2026-11-18", "2026-12-18"),
    ).toBeNull();
  });

  it("devolve null com moedas misturadas ou menos de dois fechos", () => {
    expect(
      storedSeries(
        [row("2026-11-18", 9, "GBP"), row("2026-12-17", 15)],
        "2026-11-18",
        "2026-12-18",
      ),
    ).toBeNull();
    expect(storedSeries([row("2026-12-17", 15)], "2026-12-17", "2026-12-18")).toBeNull();
  });
});

describe("isolatedSpikes", () => {
  /** 60 fechos com ±0,6 % por dia e, por cima, as alterações pedidas. */
  const series = (changes: Record<number, number> = {}) => {
    let close = 100;
    return Array.from({ length: 60 }, (_, i) => {
      close *= 1 + (i % 2 ? 0.006 : -0.006);
      return {
        date: addDays("2026-10-01", i),
        close: close * (1 + (changes[i] ?? 0)),
      };
    });
  };

  it("assinala um fecho errado: +8 % num dia, desfeito no seguinte", () => {
    const [spike, ...rest] = isolatedSpikes(series({ 50: 0.08 }));
    expect(rest).toEqual([]);
    expect(spike!.date).toBe(addDays("2026-10-01", 50));
    expect(spike!.changePct).toBeGreaterThan(7);
  });

  it("não assinala o último fecho, um degrau que fica, nem oscilações normais", () => {
    expect(isolatedSpikes(series())).toEqual([]);
    expect(isolatedSpikes(series({ 59: 0.08 }))).toEqual([]);
    const step = Object.fromEntries(Array.from({ length: 10 }, (_, k) => [50 + k, 0.08]));
    expect(isolatedSpikes(series(step))).toEqual([]);
    expect(isolatedSpikes(series({ 50: -0.035 }))).toEqual([]);
  });

  it("sem histórico para saber o que é normal, não assinala nada", () => {
    expect(isolatedSpikes(series({ 50: 0.08 }).slice(40))).toEqual([]);
  });
});
