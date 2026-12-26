/**
 * Falha de rede (ou serviço de autenticação em baixo) ao renovar a sessão.
 * Não é uma sessão inválida: a sessão continua guardada no dispositivo.
 */
export function isConnectionError(error: unknown): boolean {
  return error instanceof Error && error.name === "AuthRetryableFetchError";
}

/** Idade a partir da qual os dados voltam a ser lidos ao regressar à app. */
export const REFRESH_ON_RETURN_MS = 5 * 60_000;

/** Regressar à app há pouco tempo não repete os pedidos; ao fim de 5 minutos, sim. */
export function shouldRefreshOnReturn(dataUpdatedAt: number, now: number = Date.now()): boolean {
  return now - dataUpdatedAt >= REFRESH_ON_RETURN_MS;
}

/** Que fazer com cada evento de autenticação do Supabase. */
export type AuthAction = "none" | "reload" | "clear";

/**
 * O Supabase repete `SIGNED_IN` sempre que o separador volta a ficar visível.
 * Só há dados a reler quando o utilizador muda; ao sair, apaga-se o que está
 * em memória. `lastUserId` é `undefined` antes do primeiro evento.
 */
export function authAction(
  event: string,
  userId: string | null,
  lastUserId: string | null | undefined,
): AuthAction {
  if (event === "SIGNED_OUT") return "clear";
  if (event === "USER_UPDATED") return "reload";
  if (event !== "SIGNED_IN" || lastUserId === undefined) return "none";
  return userId === lastUserId ? "none" : "reload";
}
