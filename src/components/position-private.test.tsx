import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OpenLots } from "@/components/asset-position-dividends";
import { MetalPositionPanel } from "@/components/metal-position-panel";
import { summarizeMetal } from "@/lib/metals";

// Valores inventados e pouco comuns, para se reconhecerem no HTML.
const lots = [
  { id: "l1", originalQuantity: 731.25, quantity: 731.25, unitCost: 1.31, traded_at: "2026-02-03" },
];
const summary = summarizeMetal({
  buys: [
    {
      id: "l1",
      traded_at: "2026-02-03",
      quantity: 731.25,
      price: 1.2,
      fee: 80.4375,
      premium_rate: 0.0917,
    },
  ],
  storage: [
    { id: "f1", incurred_at: "2026-03-01", grams: 6.13, amount: 8.27, price_per_gram: 1.349 },
  ],
  lots: [{ ...lots[0]!, quantity: 725.12 }],
  hasSales: false,
  currentPrice: 1.4,
  discount: 0.03,
});

const metal = (hidden: boolean) =>
  renderToStaticMarkup(
    <MetalPositionPanel
      summary={summary}
      expenses={[
        {
          id: "f1",
          incurred_at: "2026-03-01",
          amount: 8.27,
          grams_deducted: 6.13,
          price_per_gram: 1.349,
          notes: null,
        },
      ]}
      custody={{ custodian: null, vault_ref: null, plan_name: null }}
      hidden={hidden}
      onDeleteExpense={() => {}}
    />,
  );

/** Quantidade × cotação pública = valor: as quantidades também são segredo. */
describe("ficha da posição no modo privado", () => {
  it("não escreve quantidades nos lotes", () => {
    expect(renderToStaticMarkup(<OpenLots lots={lots} hidden={false} />)).toContain("731,25");
    expect(renderToStaticMarkup(<OpenLots lots={lots} hidden />)).not.toContain("731");
  });

  it("não escreve gramas nem preço pago nas tabelas de metais", () => {
    const seen = metal(false);
    for (const v of ["731,25", "725,12", "6,13", "1,3100"]) expect(seen).toContain(v);
    const out = metal(true);
    for (const v of ["731", "725", "6,13", "1,3100", "8,27"]) expect(out).not.toContain(v);
  });
});
