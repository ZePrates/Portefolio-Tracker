import { describe, expect, it } from "vitest";
import { editValues } from "@/lib/movement-edit";
import { parseNumberPt } from "@/lib/format";
import { decimalInput } from "@/lib/utils";

const usd = {
  quantity: 12.5,
  price: 46,
  price_native: 50,
  fee: 4.6,
  fee_native: 5,
  fx_rate: 0.92,
  traded_at: "2026-03-10",
};

describe("editar um movimento", () => {
  it("mostra a comissão na moeda do ativo, não em EUR", () => {
    // Com os 4,60 € no campo, gravar sem mexer em nada passava a comissão a 4,60 USD.
    expect(editValues(usd)).toEqual({
      quantity: "12,5",
      price: "50",
      fee: "5",
      date: "2026-03-10",
    });
  });

  it("sem valores nativos guardados, reconverte pelo câmbio do movimento", () => {
    const v = editValues({ ...usd, price_native: null, fee_native: null });
    expect(parseNumberPt(v.price)).toBeCloseTo(50, 10);
    expect(parseNumberPt(v.fee)).toBeCloseTo(5, 10);
  });

  it("não arredonda a quantidade", () => {
    expect(editValues({ ...usd, quantity: 0.12345678 }).quantity).toBe("0,12345678");
  });
});

describe("decimalInput", () => {
  it.each([
    [1234.5, "1234,5"],
    [0.0000001, "0,0000001"],
    [0, "0"],
    [null, ""],
    [Number.NaN, ""],
  ])("%s → %s", (value, text) => {
    expect(decimalInput(value)).toBe(text);
  });
});
