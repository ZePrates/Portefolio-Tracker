import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Cor de um ganho (verde), perda (vermelho) ou zero. */
export const pnlTone = (v: number) =>
  v > 0 ? "text-success" : v < 0 ? "text-destructive" : "text-muted-foreground";

/** Número → texto de um campo, com vírgula decimal e sem arredondar ("12,345"). */
export function decimalInput(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "";
  const text = String(value);
  const plain = text.includes("e") ? value.toFixed(15).replace(/0+$/, "").replace(/\.$/, "") : text;
  return plain.replace(".", ",");
}
