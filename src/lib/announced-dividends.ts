/**
 * Estado de cada dividendo para mostrar na página e no calendário — lógica pura.
 * Os já anunciados (ex-date passada, pagamento por chegar) juntam-se à projeção. A projeção começa a seguir à última
 * ex-date conhecida, por isso, sem estes, os pagamentos mais próximos faltavam.
 */

import type { ProjectedDividend } from "@/lib/dividend-calendar";
import { grossOf, netOf, type DividendRecord } from "@/lib/dividends";
import type { Dividend } from "@/lib/portfolio-types";

export type DividendState = "received" | "scheduled" | "unconfirmed";

/**
 * Recebido (data confirmada e passada), anunciado (data por chegar) ou por
 * confirmar (a data estimada já passou, mas o extrato ainda não a confirma).
 */
export function dividendState(
  d: DividendRecord & { payment_date_estimated?: boolean | null },
  today: string,
): DividendState {
  const pay = (d.payment_date ?? d.paid_at)?.slice(0, 10);
  if (!pay || d.status === "unknown") return "unconfirmed";
  if (pay > today) return "scheduled";
  if (d.payment_date_estimated === true) return "unconfirmed";
  if (d.payment_date_estimated == null && d.status === "scheduled") return "unconfirmed";
  return "received";
}

export interface CalendarEvent extends ProjectedDividend {
  /** Anunciado pela empresa (e não projetado a partir do histórico). */
  announced: boolean;
}

export function withAnnounced(
  projected: ProjectedDividend[],
  dividends: Dividend[],
  today: string,
): CalendarEvent[] {
  const announced = dividends
    .filter((d) => d.asset_id != null && dividendState(d, today) === "scheduled")
    .map((d): CalendarEvent => {
      const gross = grossOf(d);
      const net = netOf(d);
      const paymentDate = (d.payment_date ?? d.paid_at).slice(0, 10);
      return {
        assetId: d.asset_id!,
        assetName: d.asset_name,
        exDate: (d.ex_date ?? paymentDate).slice(0, 10),
        paymentDate,
        perShareNative: Number(d.per_share_native ?? 0) || 0,
        currency: (d.currency ?? "EUR").toUpperCase(),
        quantity: Number(d.eligible_quantity ?? 0) || 0,
        gross,
        tax: Math.max(0, gross - net),
        net,
        announced: true,
      };
    });
  const known = new Set(announced.map((e) => `${e.assetId}|${e.exDate}`));
  return [
    ...announced,
    ...projected
      .filter((e) => !known.has(`${e.assetId}|${e.exDate}`))
      .map((e) => ({ ...e, announced: false })),
  ].sort(
    (a, b) => a.paymentDate.localeCompare(b.paymentDate) || a.assetName.localeCompare(b.assetName),
  );
}
