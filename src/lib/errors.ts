/**
 * Erros da base de dados → mensagens em PT-PT para o utilizador.
 * O erro original fica no log do servidor (nunca é exposto em bruto).
 */

interface DbErrorLike {
  code?: string;
  message?: string;
  details?: string | null;
}

const MESSAGES: Record<string, string> = {
  "23505": "Este registo já existe (duplicado).",
  "23503": "O registo está ligado a outro que não existe ou foi apagado.",
  "23514": "Valor inválido: viola uma regra de validação dos dados.",
  "23502": "Falta um campo obrigatório.",
  "22P02": "Formato de valor inválido.",
  "42501": "Sem permissão para esta operação.",
  PGRST116: "Registo não encontrado.",
};

export function dbErrorMessage(error: DbErrorLike | null | undefined, fallback?: string): string {
  if (!error) return fallback ?? "Erro desconhecido na base de dados.";
  return (error.code && MESSAGES[error.code]) || fallback || "Erro ao aceder à base de dados.";
}

/**
 * Erro de validação (zod) → frase para o utilizador. O `message` do zod é a lista
 * de problemas em JSON, e era isso que aparecia na notificação de erro.
 */
export function validationMessage(error: unknown): string | null {
  if (!(error instanceof Error) || error.name !== "ZodError") return null;
  const issues = (error as Error & { issues?: { message?: unknown }[] }).issues ?? [];
  const messages = issues
    .map((i) => i.message)
    .filter((m): m is string => typeof m === "string" && m.length > 0);
  return messages.length > 0 ? [...new Set(messages)].slice(0, 3).join(" ") : "Dados inválidos.";
}

/** Constrói o Error a lançar; regista o erro original no servidor. */
export function dbError(error: DbErrorLike | null | undefined, fallback?: string): Error {
  if (error) console.error("[db]", error.code ?? "", error.message ?? "", error.details ?? "");
  return new Error(dbErrorMessage(error, fallback));
}
