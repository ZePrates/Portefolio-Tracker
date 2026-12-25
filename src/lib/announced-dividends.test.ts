import { describe, expect, it } from "vitest";
import { dividendState, withAnnounced } from "@/lib/announced-dividends";
import { projectDividendCalendar } from "@/lib/dividend-calendar";
import type { Dividend } from "@/lib/portfolio-types";

const div = (exDate: string, payment: string, status: string): Dividend => ({
  id: `${exDate}`,
  user_id: "u",
  asset_id: "a",
  asset_name: "REIT Teste",
  amount: 10,
  gross_amount: 10,
  net_amount: 8.5,
  paid_at: payment,
  payment_date: payment,
  payment_date_estimated: status === "scheduled",
  created_at: payment,
  ex_date: exDate,
  per_share_native: 1,
  currency: "EUR",
  eligible_quantity: 10,
  status,
});

describe("withAnnounced", () => {
  const today = "2026-12-25";
  const dividends = [
    div("2026-03-18", "2026-04-08", "received"),
    div("2026-06-18", "2026-07-08", "received"),
    div("2026-09-18", "2026-10-08", "received"),
    div("2026-12-18", "2027-01-08", "scheduled"),
  ];
  const calendar = projectDividendCalendar({
    assets: [
      {
        id: "a",
        name: "REIT Teste",
        class: "reit",
        isin: null,
        ticker: null,
        status: "open",
        quantity: 10,
        native_currency: "EUR",
      },
    ],
    history: dividends.map((d) => ({
      asset_id: d.asset_id,
      ex_date: d.ex_date ?? null,
      per_share_native: d.per_share_native ?? null,
      currency: d.currency ?? null,
    })),
    today,
    months: 12,
  });

  it("a projeção sozinha salta o pagamento já anunciado de janeiro", () => {
    expect(calendar.events.some((e) => e.paymentDate.startsWith("2027-01"))).toBe(false);
  });

  it("junta o anunciado, em primeiro lugar e com o valor registado", () => {
    const events = withAnnounced(calendar.events, dividends, today);
    expect(events[0]).toMatchObject({
      paymentDate: "2027-01-08",
      gross: 10,
      net: 8.5,
      announced: true,
    });
    expect(events).toHaveLength(calendar.events.length + 1);
    expect(events.slice(1).every((e) => !e.announced)).toBe(true);
  });

  it("não repete um dividendo que também esteja na projeção, nem inclui os já recebidos", () => {
    const projected = [{ ...calendar.events[0]!, exDate: "2026-12-18" }];
    expect(withAnnounced(projected, dividends, today)).toHaveLength(1);
  });
});

describe("dividendState", () => {
  const today = "2027-01-02";
  const at = (payment: string, estimated: boolean, status = "received") =>
    dividendState(
      { ...div("2026-12-10", payment, status), payment_date_estimated: estimated },
      today,
    );

  it("uma estimativa cuja data passou fica por confirmar, mesmo gravada como recebida", () => {
    expect(at("2026-12-30", true)).toBe("unconfirmed");
    expect(at("2026-12-30", true, "scheduled")).toBe("unconfirmed");
  });
  it("com data do extrato é recebido; no futuro é anunciado", () => {
    expect(at("2026-12-30", false)).toBe("received");
    expect(at("2027-01-08", true, "scheduled")).toBe("scheduled");
  });
  it("estado desconhecido nunca conta como recebido", () => {
    expect(at("2026-12-30", false, "unknown")).toBe("unconfirmed");
  });
});
