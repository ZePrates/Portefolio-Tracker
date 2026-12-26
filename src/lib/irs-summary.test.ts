import { describe, expect, it } from "vitest";
import {
  countryWithCode,
  defaultTaxYear,
  incomeEntries,
  plainAmount,
  toTsv,
} from "@/lib/irs-summary";
import type { DividendTaxLine, InterestTaxLine } from "@/lib/tax-report";

const BASE = {
  assetId: "a",
  assetName: "Ativo",
  country: "US",
  annex: "J",
  code: "E11",
  gross: 10,
  taxWithheld: 1.5,
  net: 8.5,
  count: 1,
  hasEstimatedDates: false,
  creditableTax: 1.5,
} as const;
const div = (over: Partial<DividendTaxLine>): DividendTaxLine => ({ ...BASE, ...over });

describe("defaultTaxYear", () => {
  it("na passagem de ano abre o ano que acabou, até ao fim do prazo de entrega", () => {
    expect(defaultTaxYear("2026-12-31")).toBe(2026);
    expect(defaultTaxYear("2027-01-01")).toBe(2026);
    expect(defaultTaxYear("2027-06-30")).toBe(2026);
    expect(defaultTaxYear("2027-07-01")).toBe(2027);
  });
});

describe("incomeEntries", () => {
  it("soma por anexo, código e país, e mantém os juros à parte dos dividendos", () => {
    const interest: InterestTaxLine = {
      assetId: "p",
      assetName: "P2P",
      country: "EE",
      annex: "J",
      code: "E21",
      gross: 48.3,
      taxWithheld: 0,
      net: 48.3,
      count: 12,
    };
    const rows = incomeEntries({
      dividends: [
        div({ assetName: "REIT A", gross: 0.1, taxWithheld: 0.02 }),
        div({ assetName: "REIT B", gross: 0.2, taxWithheld: 0.03 }),
        div({ assetName: "ETF", country: "IE", gross: 22.5, taxWithheld: 0 }),
        div({ assetName: "Nacional", country: "PT", annex: "E", code: "E10", gross: 30 }),
      ],
      interest: [interest],
    });
    expect(rows.map((r) => [r.annex, r.code, r.country, r.gross, r.taxWithheld])).toEqual([
      ["J", "E11", "IE", 22.5, 0],
      ["J", "E11", "US", 0.3, 0.05],
      ["J", "E21", "EE", 48.3, 0],
      ["E", "E10", "PT", 30, 1.5],
    ]);
    expect(rows[1]!.assets).toEqual(["REIT A", "REIT B"]);
  });
});

describe("textos para copiar", () => {
  it("valores sem milhares nem símbolo, com vírgula decimal", () => {
    expect(plainAmount(12345.6)).toBe("12345,60");
    expect(plainAmount(-29.5)).toBe("-29,50");
  });
  it("países por extenso, sem inventar quando falta", () => {
    expect(countryWithCode("EE")).toBe("Estónia (EE)");
    expect(countryWithCode(null)).toBe("país por confirmar");
  });
  it("tabulações dentro das células não partem a folha", () => {
    expect(
      toTsv([
        ["a\tb", "1"],
        ["c", "2"],
      ]),
    ).toBe("a b\t1\nc\t2");
  });
});
