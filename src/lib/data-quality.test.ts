import { describe, expect, it } from "vitest";
import { dataQualityAlerts, type DqAsset, type DqInput } from "./data-quality";

const TODAY = "2026-10-07";

const asset = (p: Partial<DqAsset> & { id: string }): DqAsset => ({
  name: p.id,
  class: "acao_dividendo",
  status: "open",
  quantity: 10,
  current_price: 100,
  ticker: "O",
  isin: null,
  price_updated_at: "2026-10-06T10:00:00Z",
  ...p,
});

const base = (p: Partial<DqInput>): DqInput => ({
  assets: [],
  transactions: [],
  dividends: [],
  holdingsCoverage: new Map(),
  today: TODAY,
  ...p,
});

const codes = (input: DqInput) => dataQualityAlerts(input).map((a) => a.code);

describe("dataQualityAlerts", () => {
  it("carteira limpa não gera alertas", () => {
    const a = asset({ id: "a" });
    expect(
      codes(
        base({
          assets: [a],
          transactions: [
            {
              id: "t",
              asset_id: "a",
              type: "buy",
              quantity: 10,
              price: 90,
              traded_at: "2025-01-01",
            },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it("deteta preço desatualizado e preço em falta", () => {
    expect(codes(base({ assets: [asset({ id: "a", price_updated_at: "2026-09-18" })] }))).toEqual([
      "stale_price",
    ]);
    expect(codes(base({ assets: [asset({ id: "a", current_price: 0 })] }))).toEqual([
      "missing_price",
    ]);
  });

  it("deteta divergência entre quantidade e livro de movimentos", () => {
    const out = dataQualityAlerts(
      base({
        assets: [asset({ id: "a", quantity: 12 })],
        transactions: [
          { id: "t", asset_id: "a", type: "buy", quantity: 10, price: 90, traded_at: "2025-01-01" },
        ],
      }),
    );
    expect(out[0]).toMatchObject({ code: "ledger_mismatch", severity: "error" });
  });

  it("ETF sem holdings e com cobertura baixa", () => {
    const etf = asset({ id: "e", class: "etf", isin: "IE00BK5BQT80", ticker: "VWCE" });
    expect(codes(base({ assets: [etf] }))).toEqual(["etf_no_holdings"]);
    expect(codes(base({ assets: [etf], holdingsCoverage: new Map([["e", 0.3]]) }))).toEqual([
      "etf_low_coverage",
    ]);
  });

  it("dividendos de ação dos EUA sem retenção geram aviso; ETF IE não", () => {
    const us = asset({ id: "us", ticker: "O" });
    const ie = asset({ id: "ie", class: "etf", isin: "IE00BK5BQT80", ticker: "VHYL" });
    const out = dataQualityAlerts(
      base({
        assets: [us, ie],
        holdingsCoverage: new Map([["ie", 0.9]]),
        dividends: [
          { asset_id: "us", amount: 10, gross_amount: 10, tax_amount: 0 },
          { asset_id: "us", amount: 10, gross_amount: 10, tax_amount: 0 },
          { asset_id: "ie", amount: 10, gross_amount: 10, tax_amount: 0 },
        ],
      }),
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ code: "dividend_without_tax", assetId: "us", count: 2 });
  });

  it("assinala câmbios por confirmar e datas de pagamento estimadas", () => {
    const out = codes(
      base({
        assets: [asset({ id: "a" })],
        transactions: [
          {
            id: "t",
            asset_id: "a",
            type: "buy",
            quantity: 10,
            price: 90,
            traded_at: "2025-01-01",
            native_currency: "USD",
            fx_source: null,
          },
        ],
        dividends: [{ asset_id: "a", amount: 1, tax_amount: 0.15, payment_date_estimated: true }],
      }),
    );
    expect(out).toContain("fx_unconfirmed");
    expect(out).toContain("estimated_payment_dates");
  });

  it("ordena por gravidade (erros primeiro)", () => {
    const out = dataQualityAlerts(
      base({
        assets: [
          asset({ id: "b", price_updated_at: "2026-01-01" }),
          asset({ id: "a", current_price: 0 }),
        ],
      }),
    );
    expect(out.map((a) => a.severity)).toEqual(["error", "warning"]);
  });

  it("P2P importado há mais de 40 dias pede nova importação", () => {
    const p2p = asset({ id: "s", class: "p2p", quantity: 0, current_price: 0, ticker: null });
    const at = (last: string) =>
      codes(base({ assets: [p2p], p2pLastMovement: new Map([["s", last]]) }));
    expect(at("2026-08-20")).toEqual(["p2p_stale_import"]);
    expect(at("2026-10-05")).toEqual([]);
    // P2P manual (sem movimentos importados) não é avisado.
    expect(codes(base({ assets: [p2p] }))).toEqual([]);
  });
});

describe("composição antiga, fechos suspeitos e metais", () => {
  const etf = asset({ id: "e", class: "etf", isin: "IE00BK5BQT80" });
  const etfInput = (p: Partial<DqInput>) =>
    base({ assets: [etf], holdingsCoverage: new Map([["e", 1]]), ...p });

  it("avisa quando a composição do ETF tem mais de 60 dias", () => {
    const at = (d: string) => codes(etfInput({ holdingsAsOf: new Map([["e", d]]) }));
    expect(at("2025-12-31")).toEqual(["etf_stale_composition"]);
    expect(at("2026-08-31")).toEqual([]);
    expect(at("2026-08-08")).toEqual([]);
    const [alert] = dataQualityAlerts(etfInput({ holdingsAsOf: new Map([["e", "2025-12-31"]]) }));
    // Sem "há N dias": a mensagem é a chave de "dispensar" e mudaria todos os dias.
    expect(alert!.message).toContain("31/12/2025");
  });

  it("assinala um fecho isolado recente e esquece os antigos", () => {
    const closes = (spikeAt: number) => {
      const list = Array.from({ length: 80 }, (_, i) => ({
        date: new Date(Date.parse("2026-07-19T00:00:00Z") + i * 86_400_000)
          .toISOString()
          .slice(0, 10),
        close: 100 * (i % 2 ? 1.005 : 1) * (i === spikeAt ? 1.08 : 1),
      }));
      return new Map([["e", list]]);
    };
    expect(codes(etfInput({ closes: closes(70) }))).toEqual(["suspect_close"]);
    expect(codes(etfInput({ closes: closes(20) }))).toEqual([]);
  });

  it("metal: as gramas guardadas têm de bater com compras menos taxas em gramas", () => {
    const metal = (quantity: number) =>
      base({
        assets: [asset({ id: "m", class: "metal", ticker: null, quantity })],
        transactions: [
          { id: "b", asset_id: "m", type: "buy", quantity: 100, price: 1, traded_at: "2026-01-01" },
          {
            id: "f",
            asset_id: "m",
            type: "storage",
            quantity: 2,
            price: 0,
            traded_at: "2026-02-01",
          },
        ],
      });
    expect(codes(metal(98))).toEqual([]);
    expect(codes(metal(100))).toEqual(["ledger_mismatch"]);
  });

  it("um dividendo ainda por pagar não pede confirmação da data", () => {
    const div = (status: string) =>
      base({
        assets: [asset({ id: "a", withholding_rate: 0 })],
        dividends: [{ asset_id: "a", amount: 5, status, payment_date_estimated: true }],
      });
    expect(codes(div("scheduled"))).toEqual([]);
    expect(codes(div("received"))).toEqual(["estimated_payment_dates"]);
  });
});
