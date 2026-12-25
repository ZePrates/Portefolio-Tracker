import { describe, expect, it } from "vitest";
import { companyNameKey, issuerNameKey } from "@/lib/exposure-display";
import { holdingIndex, issuerResolver, sameHolding } from "@/lib/holding-identity";

describe("nome do emitente", () => {
  it("iguala as formas das várias gestoras", () => {
    const groups = [
      ["Coca-Cola Co/The", "COCA COLA", "The Coca-Cola Company"],
      ["Novo Nordisk A/S-B", "NOVO NORDISK CLASS B", "Novo Nordisk A/S"],
      ["SAMSUNG ELECTRONICS NON VOTING PRE", "Samsung Electronics Co Ltd"],
      ["BANK OF CHINA LTD H", "Bank of China Ltd"],
      ["Nestlé SA-Reg", "NESTLE SA"],
      ["Atlas Copco Ab-A Shs", "ATLAS COPCO CLASS A"],
      ["Procter & Gamble Co/The", "The Procter & Gamble Company"],
    ];
    for (const [first, ...rest] of groups)
      for (const other of rest) expect(issuerNameKey(other)).toBe(issuerNameKey(first!));
  });
  it("mantém «holding» e «REIT» na chave que junta empresas", () => {
    expect(issuerNameKey("KEPPEL REIT")).not.toBe(issuerNameKey("KEPPEL"));
    expect(companyNameKey("AGREE REALTY REIT")).toBe(companyNameKey("Agree Realty Corporation"));
  });
});

describe("mesma empresa", () => {
  it("classes de ações do mesmo emitente", () => {
    expect(
      sameHolding(
        { name: "ALPHABET CLASS A", isin: "US02079K3059" },
        { name: "Alphabet Inc", isin: "US02079K1079" },
      ),
    ).toBe(true);
    expect(
      sameHolding(
        { name: "VOLKSWAGEN NON-VOTING PREF AG", isin: "DE0007664039" },
        { name: "Volkswagen AG", isin: "DE0007664005" },
      ),
    ).toBe(true);
  });
  it("o ticker não chega quando só um lado tem ISIN e os nomes não coincidem", () => {
    const direct = holdingIndex([{ name: "Kimberly-Clark Corporation", symbol: "KMB" }]);
    expect(
      direct({ name: "Kotak Mahindra Bank Ltd", symbol: "KMB", isin: "INE237A01036" }),
    ).toBeUndefined();
    expect(direct({ name: "KIMBERLY CLARK", symbol: "KMB", isin: "US4943681035" })?.symbol).toBe(
      "KMB",
    );
  });
  it("uma ADR sem ISIN liga-se pelo nome à ação da bolsa de origem", () => {
    const key = issuerResolver([
      { name: "NOVO NORDISK CLASS B", symbol: "NOVO B", isin: "DK0062498333" },
      { name: "Novo Nordisk A/S", symbol: "NVO" },
    ]);
    expect(key({ name: "Novo Nordisk A/S", symbol: "NVO" })).toBe(
      key({ name: "NOVO NORDISK CLASS B", isin: "DK0062498333" }),
    );
  });
});
