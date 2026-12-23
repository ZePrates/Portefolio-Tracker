import { describe, expect, it } from "vitest";
import { isharesHoldingsUrl, parseIsharesHoldings } from "./ishares.ts";

const col = (value: unknown[]) => ({ value });

// Excerto da resposta real do SEC0 (IE000I8KRLL9), 22/12/2026; pesos ajustados para somar 100.
const all = {
  asOfDate: { value: 20261222 },
  ticker: col(["AVGO", "2330", "000660", "IXTH7", "USD"]),
  issueName: col(["BROADCOM INC", "TAIWAN SEMICONDUCTOR MANUFACTURING", "SK HYNIX", "EMINI TECHNOLOGY SELECT SECTOR MAR", "USD CASH"]),
  sectorName: col(["Information Technology", "Information Technology", "Information Technology", "Cash and/or Derivatives", "Cash and/or Derivatives"]),
  assetClass: col(["Equity", "Equity", "Equity", "Futures", "Cash"]),
  isin: col(["US11135F1012", "TW0002330008", "KR7000660001", null, null]),
  countryOfRisk: col(["United States", "Taiwan", "Korea (South)", null, "United States"]),
  exchange: col(["NASDAQ", "Taiwan Stock Exchange", "Korea Exchange (Stock Market)", "Chicago Mercantile Exchange", null]),
  marketCurrencyCode: col(["USD", "TWD", "KRW", "USD", "USD"]),
  marketValue: col([468214917.62, 418997375.8, 262950665.07, 0, -4172165.42]),
  holdingPercent: col([60, 30.5, 9.5, 0, -0.07429]),
};
const body = (over: Record<string, unknown> = {}) => ({
  componentsByNameMap: { holdings: { containersByNameMap: { all: { dataPointsByNameMap: { ...all, ...over } } } } },
});

describe("parseIsharesHoldings", () => {
  const { asOf, rows } = parseIsharesHoldings(body());

  it("lê a data e converte os pesos em percentagem para fração", () => {
    expect(asOf).toBe("2026-12-22");
    expect(rows[1].weight).toBeCloseTo(0.305, 10);
    expect(rows.reduce((s, r) => s + r.weight, 0)).toBeCloseTo(1, 10);
  });

  it("mantém ISIN, país, setor, bolsa, moeda e valor de mercado", () => {
    expect(rows[2]).toEqual({
      name: "SK HYNIX", symbol: "000660", isin: "KR7000660001", weight: 0.095, sector: "Information Technology",
      country: "Korea (South)", currency: "KRW", asset_class: "Equity", exchange: "Korea Exchange (Stock Market)", mv: 262950665.07,
    });
  });

  it("ignora posições com peso zero ou negativo (futuros e dinheiro a descoberto)", () => {
    expect(rows.map((r) => r.symbol)).toEqual(["AVGO", "2330", "000660"]);
  });

  it("falha com mensagem clara quando a resposta muda de formato", () => {
    expect(() => parseIsharesHoldings({})).toThrow(/não reconhecido/);
    expect(() => parseIsharesHoldings(body({ holdingPercent: col([60]) }))).toThrow(/não reconhecido/);
    expect(() => parseIsharesHoldings(body({ asOfDate: { value: null } }))).toThrow(/sem data/);
  });
});

describe("isharesHoldingsUrl", () => {
  it("pede só a composição do fundo indicado", () => {
    const u = new URL(isharesHoldingsUrl("319084"));
    expect(u.origin).toBe("https://www.ishares.com");
    expect(u.searchParams.get("portfolioId")).toBe("319084");
    expect(u.searchParams.get("component")).toBe("holdings");
  });
});
