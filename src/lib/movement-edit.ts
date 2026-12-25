import type { TradeFormValues } from "@/lib/trade-form";
import { decimalInput } from "@/lib/utils";

/** O que interessa de um movimento guardado para o voltar a editar. */
export interface EditableMovement {
  quantity: number;
  /** Preço e comissão em EUR. */
  price: number;
  fee: number | null;
  /** Os mesmos na moeda do ativo, que é a que o servidor recebe. */
  price_native: number | null;
  fee_native?: number | null;
  fx_rate?: number | null;
  traded_at: string;
}

/**
 * Valores do formulário a partir do movimento guardado, tudo na moeda do ativo. A
 * comissão em EUR não serve: o servidor volta a convertê-la e mudava a cada gravação.
 */
export function editValues(t: EditableMovement): TradeFormValues {
  const rate = Number(t.fx_rate) > 0 ? Number(t.fx_rate) : 1;
  return {
    quantity: decimalInput(Number(t.quantity)),
    price: decimalInput(Number(t.price_native ?? Number(t.price) / rate)),
    fee: decimalInput(Number(t.fee_native ?? Number(t.fee ?? 0) / rate)),
    date: t.traded_at,
  };
}
