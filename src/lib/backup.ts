/**
 * Cópia de segurança semanal: o que se copia, como se chama o ficheiro e que
 * cópias antigas se apagam. Lógica pura; a leitura, a cifra e o envio estão em
 * `backup.server.ts`.
 */

/** Tabelas copiadas e as colunas que dão uma ordem estável à leitura por páginas. */
export const BACKUP_TABLES = {
  assets: ["id"],
  transactions: ["id"],
  dividends: ["id"],
  asset_expenses: ["id"],
  asset_profiles: ["id"],
  asset_exposures: ["id"],
  etf_holdings: ["id"],
  portfolio_snapshots: ["id"],
  allocation_targets: ["id"],
  fire_settings: ["user_id"],
  dismissed_alerts: ["user_id", "alert_key"],
  p2p_cash_movements: ["id"],
  p2p_round_movements: ["id"],
  tax_documents: ["id"],
  tax_year_settings: ["user_id", "tax_year"],
  watchlist: ["id"],
  investor_profiles: ["user_id"],
  asset_price_history: ["asset_id", "price_date"],
} as const satisfies Record<string, readonly string[]>;

/** Tabelas que ficam de fora de propósito: só servem as notificações e refazem-se sozinhas. */
export const BACKUP_EXCLUDED = ["push_subscriptions", "notification_log"] as const;

/** Sem estas linhas, a cópia está vazia (chave sem acesso) e não pode contar como boa. */
export const BACKUP_REQUIRED = ["assets", "transactions"] as const;

/** Cópias semanais guardadas (cerca de 3 meses). */
export const BACKUP_KEEP = 12;

export const BACKUP_PREFIX = "copias/portefolio-";
const NAME = /^copias\/portefolio-\d{4}-\d{2}-\d{2}\.ptbk$/;

/** Bucket privado com os relatórios fiscais; `tax_documents.file_path` aponta para lá. */
export const BACKUP_BUCKET = "tax-documents";

/**
 * Limite do conjunto dos ficheiros copiados. A cópia é cifrada em memória e há 12
 * guardadas: acima disto os mais antigos ficam de fora e a tarefa avisa.
 */
export const BACKUP_MAX_FILE_BYTES = 40 * 1024 * 1024;

export interface BackupFile {
  path: string;
  /** Conteúdo em base64. */
  data: string;
}

export interface BackupContent {
  version: 1;
  createdAt: string;
  tables: Record<string, Record<string, unknown>[]>;
  /** Ficheiros do bucket (ausente nas cópias anteriores a 25/12/2026). */
  files?: BackupFile[];
}

/** Ficheiros a copiar, dos anos mais recentes para os mais antigos. */
export function filesToBackup(taxDocuments: readonly Record<string, unknown>[]): string[] {
  const rows = taxDocuments
    .filter((d) => typeof d["file_path"] === "string" && d["file_path"] !== "")
    .sort((a, b) => Number(b["tax_year"]) - Number(a["tax_year"]));
  return [...new Set(rows.map((d) => d["file_path"] as string))];
}

export function backupPathname(date: string): string {
  return `${BACKUP_PREFIX}${date}.ptbk`;
}

/** Cópias a apagar: tudo menos as `keep` mais recentes. Ignora ficheiros com outro nome. */
export function backupsToDelete(pathnames: readonly string[], keep = BACKUP_KEEP): string[] {
  return pathnames
    .filter((p) => NAME.test(p))
    .sort()
    .reverse()
    .slice(keep);
}

/** Problema com a frase-chave, ou null se serve. */
export function passphraseProblem(value: string | undefined): string | null {
  if (!value) return "BACKUP_PASSPHRASE em falta: a cópia não foi feita.";
  if (value.length < 16) return "BACKUP_PASSPHRASE demasiado curta: usa pelo menos 16 caracteres.";
  return null;
}
