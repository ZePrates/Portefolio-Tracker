import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  BACKUP_MAX_FILE_BYTES,
  BACKUP_PREFIX,
  BACKUP_REQUIRED,
  BACKUP_TABLES,
  backupPathname,
  backupsToDelete,
  filesToBackup,
  type BackupContent,
  type BackupFile,
} from "@/lib/backup";

/**
 * Formato: "PTBK1" + sal (16) + iv (12) + etiqueta GCM (16) + JSON comprimido e cifrado
 * com AES-256-GCM; chave derivada da frase-chave com scrypt. Qualquer mudança aqui tem
 * de ser acompanhada em `scripts/abrir-copia.mjs`.
 */
const MAGIC = Buffer.from("PTBK1");
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const PAGE = 1000;

export function encryptBackup(content: BackupContent, passphrase: string): Buffer {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", scryptSync(passphrase, salt, 32, SCRYPT), iv);
  const body = Buffer.concat([
    cipher.update(gzipSync(Buffer.from(JSON.stringify(content)))),
    cipher.final(),
  ]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function decryptBackup(file: Buffer, passphrase: string): BackupContent {
  if (!file.subarray(0, 5).equals(MAGIC)) throw new Error("O ficheiro não é uma cópia da app.");
  const key = scryptSync(passphrase, file.subarray(5, 21), 32, SCRYPT);
  const decipher = createDecipheriv("aes-256-gcm", key, file.subarray(21, 33));
  decipher.setAuthTag(file.subarray(33, 49));
  const zipped = Buffer.concat([decipher.update(file.subarray(49)), decipher.final()]);
  return JSON.parse(gunzipSync(zipped).toString("utf8")) as BackupContent;
}

type Row = Record<string, unknown>;

/** Lê uma página de uma tabela, por ordem estável. */
export type ReadPage = (
  table: string,
  orderBy: readonly string[],
  from: number,
  to: number,
) => Promise<Row[]>;

export interface BackupStore {
  put: (pathname: string, body: Buffer) => Promise<void>;
  get: (pathname: string) => Promise<Buffer>;
  list: (prefix: string) => Promise<string[]>;
  remove: (pathnames: string[]) => Promise<void>;
}

export async function readAllTables(readPage: ReadPage): Promise<BackupContent["tables"]> {
  const tables: BackupContent["tables"] = {};
  for (const [table, orderBy] of Object.entries(BACKUP_TABLES)) {
    const rows: Row[] = [];
    for (;;) {
      const page = await readPage(table, orderBy, rows.length, rows.length + PAGE - 1);
      rows.push(...page);
      // Só termina com uma página vazia: o limite do servidor pode ser menor do que PAGE.
      if (page.length === 0) break;
    }
    tables[table] = rows;
  }
  for (const table of BACKUP_REQUIRED) {
    if (tables[table]!.length === 0) throw new Error(`A tabela ${table} veio vazia.`);
  }
  return tables;
}

/**
 * Lê os ficheiros do IRS até ao limite de tamanho. Um ficheiro que falhe ou não
 * caiba não impede a cópia do resto: conta-se em `skipped`, e a tarefa avisa.
 */
export async function readFiles(
  paths: readonly string[],
  readFile: (path: string) => Promise<Buffer>,
  maxBytes = BACKUP_MAX_FILE_BYTES,
): Promise<{ files: BackupFile[]; skipped: number }> {
  const files: BackupFile[] = [];
  let total = 0;
  let skipped = 0;
  for (const path of paths) {
    try {
      const data = await readFile(path);
      if (total + data.length > maxBytes) {
        skipped++;
        continue;
      }
      total += data.length;
      files.push({ path, data: data.toString("base64") });
    } catch (e) {
      console.error("[backup] ficheiro não lido:", e instanceof Error ? e.message : e);
      skipped++;
    }
  }
  return { files, skipped };
}

/**
 * Faz a cópia, volta a lê-la do armazenamento e confirma que abre e tem as mesmas
 * linhas. Só depois apaga as mais antigas.
 */
export async function runBackup(input: {
  date: string;
  now: string;
  passphrase: string;
  readPage: ReadPage;
  readFile: (path: string) => Promise<Buffer>;
  store: BackupStore;
}): Promise<{
  date: string;
  bytes: number;
  deleted: number;
  files: number;
  filesSkipped: number;
}> {
  const { store, passphrase } = input;
  const tables = await readAllTables(input.readPage);
  const { files, skipped } = await readFiles(
    filesToBackup(tables["tax_documents"] ?? []),
    input.readFile,
  );
  const content: BackupContent = { version: 1, createdAt: input.now, tables, files };
  const file = encryptBackup(content, passphrase);
  const pathname = backupPathname(input.date);
  await store.put(pathname, file);

  const saved = decryptBackup(await store.get(pathname), passphrase);
  if (saved.createdAt !== content.createdAt) {
    throw new Error("A cópia guardada não é a que acabou de ser feita.");
  }
  for (const [table, rows] of Object.entries(content.tables)) {
    if (saved.tables[table]?.length !== rows.length) {
      throw new Error(`A cópia guardada está incompleta (${table}).`);
    }
  }
  if (saved.files?.length !== files.length) {
    throw new Error("A cópia guardada está incompleta (ficheiros).");
  }

  const old = backupsToDelete(await store.list(BACKUP_PREFIX));
  if (old.length > 0) await store.remove(old);
  return {
    date: input.date,
    bytes: file.length,
    deleted: old.length,
    files: files.length,
    filesSkipped: skipped,
  };
}

/** Armazenamento privado na Vercel (fora do Supabase), com as credenciais do deployment. */
export async function vercelBackupStore(): Promise<BackupStore> {
  const { del, get, list, put } = await import("@vercel/blob");
  return {
    put: async (pathname, body) => {
      await put(pathname, body, {
        access: "private",
        allowOverwrite: true,
        contentType: "application/octet-stream",
      });
    },
    get: async (pathname) => {
      const res = await get(pathname, { access: "private", useCache: false });
      if (!res || res.statusCode !== 200) throw new Error("A cópia não foi encontrada.");
      return Buffer.from(await new Response(res.stream).arrayBuffer());
    },
    list: async (prefix) => (await list({ prefix, limit: 1000 })).blobs.map((b) => b.pathname),
    remove: async (pathnames) => del(pathnames),
  };
}
