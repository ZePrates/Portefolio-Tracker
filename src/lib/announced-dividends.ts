/**
 * Calendário de dividendos com os já anunciados — lógica pura. Os anunciados (ex-date
 * passada, pagamento por chegar) juntam-se à projeção. A projeção começa a seguir à
 * última ex-date conhecida: sem estes, os pagamentos mais próximos faltavam.
 */

import type { ProjectedDividend } from "@/lib/dividend-calendar";
import { grossOf, netOf, paymentState, type DividendRecord } from "@/lib/dividends";

export interface CalendarEvent extends ProjectedDividend {
  /** Anunciado pela empresa (e não projetado a partir do histórico). */
  announced: boolean;
}

export type AnnouncedSource = DividendRecord & {
  ex_date?: string | null;
  per_share_native?: number | null;
  eligible_quantity?: number | null;
};

export function withAnnounced(
  projected: ProjectedDividend[],
  dividends: AnnouncedSource[],
  today: string,
): CalendarEvent[] {
  const announced = dividends
    .filter((d) => d.asset_id != null && paymentState(d, today) === "scheduled")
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
