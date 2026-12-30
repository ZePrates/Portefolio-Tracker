/** Texto de um PDF da Elementum com valores inventados (só testes). */

/** Um movimento aberto. */
export function move(
  date: string,
  description: string,
  amount: string,
  price = "",
  grams = "",
  balance = "",
): string {
  return [
    `- ${date}`,
    `Descrição da Reserva ${description}`,
    `Valor € ${amount}`,
    `Fixação de preço por grama € ${price}`,
    `Alterar (g) ${grams}`,
    `Situação actual (g) ${balance && `+ ${balance}`}`,
  ].join("\n");
}

export function elementumText(gramsHeld: string, moves: string[]): string {
  return [
    "PLANO ARGENTUM PREMIUM - BARRAS DE PRATA NA",
    "SUÍÇA",
    "Depósito",
    "9999-CH999",
    "Situação atual",
    "Armazenamento real (quantidade):",
    `${gramsHeld} g`,
    "Termos e Condições Gerais - Aceitar 01.01.2026",
    "Copyright © Elementum Portugal, Lda 2026",
    "Sequência histórica Imprimir",
    "Data",
    ...moves,
    `Mostrando os registos 1 a ${moves.length} num total de 40`,
    "Anterior 1 2 3 Seguinte",
  ].join("\n");
}
