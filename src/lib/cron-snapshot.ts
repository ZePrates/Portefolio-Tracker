/** Hora (UTC) a partir da qual uma cotação já é a do fim do dia: a do agendamento principal. */
export const EVENING_RUN_HOUR_UTC = 21;

/**
 * A fotografia de `snapshotDate` já foi tirada pela execução da noite?
 * O agendamento do GitHub é a reserva e chega horas depois, já no dia seguinte:
 * nesse caso não pode trocar os valores do fecho pelos preços da manhã seguinte.
 * Se a única fotografia desse dia for a de abrir a app de manhã (cotações
 * anteriores às 21h UTC), a reserva ainda a corrige.
 */
export function eveningSnapshotDone(input: {
  snapshotDate: string;
  today: string;
  exists: boolean;
  /** Atualização de cotações mais recente (ISO), lida antes de esta execução as atualizar. */
  latestPriceAt: string | null;
}): boolean {
  if (input.snapshotDate >= input.today || !input.exists || !input.latestPriceAt) return false;
  const evening = Date.parse(`${input.snapshotDate}T${EVENING_RUN_HOUR_UTC}:00:00Z`);
  return Date.parse(input.latestPriceAt) >= evening;
}
