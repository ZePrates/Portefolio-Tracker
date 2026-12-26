import type { ReactNode } from "react";
import { formatQuantity } from "@/lib/format";
import { privateText } from "@/components/private-value";

/**
 * Quantidade detida: no modo privado também se desfoca, porque multiplicada pela
 * cotação (que é pública) dá o valor da posição.
 */
export const privateQuantity = (quantity: number, hidden: boolean): ReactNode =>
  privateText(formatQuantity(quantity), hidden, "00,00");
