import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BACKUP_EXCLUDED,
  BACKUP_TABLES,
  backupPathname,
  backupsToDelete,
  filesToBackup,
  passphraseProblem,
} from "./backup";
import {
  decryptBackup,
  encryptBackup,
  readFiles,
  runBackup,
  type BackupStore,
  type ReadPage,
} from "./backup.server";

const PASS = "uma frase de teste bem comprida";

function memoryStore(initial: string[] = []) {
  const files = new Map<string, Buffer>(initial.map((p) => [p, Buffer.from("antiga")]));
  const store: BackupStore = {
    put: async (p, b) => void files.set(p, b),
    get: async (p) => files.get(p)!,
    list: async (prefix) => [...files.keys()].filter((p) => p.startsWith(prefix)),
    remove: async (ps) => ps.forEach((p) => files.delete(p)),
  };
  return { files, store };
}

/** Servidor que devolve no máximo `limit` linhas por pedido. */
const reader =
  (counts: Record<string, number>, limit = 1000): ReadPage =>
  async (table, _order, from, to) => {
    const end = Math.min(counts[table] ?? 0, to + 1, from + limit);
    return Array.from({ length: Math.max(0, end - from) }, (_, i) => ({ id: from + i, n: "ç €" }));
  };

const base = {
  date: "2026-12-20",
  now: "2026-12-20T20:17:00.000Z",
  passphrase: PASS,
  readFile: async (path: string) => Buffer.from(`conteúdo de ${path}`),
};

describe("cópia de segurança", () => {
  it("todas as tabelas das migrações estão na cópia ou excluídas de propósito", () => {
    const dir = "supabase/migrations";
    const created = new Set<string>();
    for (const f of readdirSync(dir).sort()) {
      const sql = readFileSync(join(dir, f), "utf8");
      for (const m of sql.matchAll(
        /(create|drop)\s+table\s+(?:if\s+(?:not\s+)?exists\s+)?(?:"?public"?\.)?"?(\w+)"?/gi,
      )) {
        if (m[1]!.toLowerCase() === "create") created.add(m[2]!);
        else created.delete(m[2]!);
      }
    }
    expect(created.size).toBeGreaterThan(10);
    const known = new Set<string>([...Object.keys(BACKUP_TABLES), ...BACKUP_EXCLUDED]);
    expect([...created].filter((t) => !known.has(t))).toEqual([]);
  });

  it("lê todas as páginas, mesmo com um limite do servidor mais baixo", async () => {
    const { files, store } = memoryStore();
    await runBackup({
      ...base,
      store,
      readPage: reader({ assets: 59, transactions: 98, etf_holdings: 2345 }, 400),
    });
    const saved = decryptBackup(files.get(backupPathname(base.date))!, PASS);
    expect(saved.tables["etf_holdings"]).toHaveLength(2345);
    expect(saved.tables["etf_holdings"]![2344]).toEqual({ id: 2344, n: "ç €" });
    expect(saved.tables["watchlist"]).toEqual([]);
  });

  it("uma leitura vazia falha e não grava nem apaga nada", async () => {
    const { files, store } = memoryStore([backupPathname("2026-01-04")]);
    await expect(runBackup({ ...base, store, readPage: reader({}) })).rejects.toThrow("vazia");
    expect([...files.keys()]).toEqual([backupPathname("2026-01-04")]);
  });

  it("se a cópia guardada não abrir, não apaga as antigas", async () => {
    const old = Array.from({ length: 13 }, (_, i) =>
      backupPathname(`2026-09-${String(i + 1).padStart(2, "0")}`),
    );
    const { files, store } = memoryStore(old);
    store.get = async () => Buffer.from("estragado");
    await expect(
      runBackup({ ...base, store, readPage: reader({ assets: 1, transactions: 1 }) }),
    ).rejects.toThrow();
    expect(old.every((p) => files.has(p))).toBe(true);
  });

  it("guarda as 12 mais recentes e não toca noutros ficheiros", () => {
    const names = Array.from({ length: 14 }, (_, i) =>
      backupPathname(`2026-10-${String(i + 1).padStart(2, "0")}`),
    );
    expect(backupsToDelete([...names, "copias/portefolio-manual.ptbk", "foto.png"])).toEqual([
      backupPathname("2026-10-02"),
      backupPathname("2026-10-01"),
    ]);
  });

  it("não abre com outra frase-chave nem com o ficheiro alterado", () => {
    const file = encryptBackup({ version: 1, createdAt: base.now, tables: {} }, PASS);
    expect(() => decryptBackup(file, "outra frase-chave qualquer")).toThrow();
    file[file.length - 1]! ^= 1;
    expect(() => decryptBackup(file, PASS)).toThrow();
  });

  it("o script de recuperação abre o que a app grava", () => {
    const dir = mkdtempSync(join(tmpdir(), "copia-"));
    try {
      const content = {
        version: 1 as const,
        createdAt: base.now,
        tables: { assets: [{ id: "a", name: "Ação" }] },
      };
      const files = [
        { path: "u1/2026/relatorio.pdf", data: Buffer.from("%PDF teste").toString("base64") },
        { path: "../../fora.pdf", data: "eA==" },
      ];
      writeFileSync(join(dir, "c.ptbk"), encryptBackup({ ...content, files }, PASS));
      execFileSync("node", ["scripts/abrir-copia.mjs", join(dir, "c.ptbk"), join(dir, "c.json")], {
        env: { ...process.env, BACKUP_PASSPHRASE: PASS },
      });
      expect(JSON.parse(readFileSync(join(dir, "c.json"), "utf8"))).toEqual(content);
      expect(readFileSync(join(dir, "c-ficheiros/u1/2026/relatorio.pdf"), "utf8")).toBe(
        "%PDF teste",
      );
      // Um caminho que saia da pasta é ignorado.
      expect(existsSync(join(dir, "fora.pdf"))).toBe(false);
      expect(existsSync(join(dir, "..", "fora.pdf"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("leva os ficheiros do IRS, dos anos mais recentes para os mais antigos", async () => {
    const docs = [
      { id: "1", tax_year: 2024, file_path: "u/2024/a.pdf" },
      { id: "2", tax_year: 2026, file_path: "u/2026/b.pdf" },
      { id: "3", tax_year: 2025, file_path: null },
    ];
    expect(filesToBackup(docs)).toEqual(["u/2026/b.pdf", "u/2024/a.pdf"]);
    const { files, store } = memoryStore();
    const plain = reader({ assets: 1, transactions: 1 });
    const result = await runBackup({
      ...base,
      store,
      readPage: async (table, order, from, to) =>
        table === "tax_documents" ? docs.slice(from, to + 1) : plain(table, order, from, to),
    });
    expect(result).toMatchObject({ files: 2, filesSkipped: 0 });
    const saved = decryptBackup(files.get(backupPathname(base.date))!, PASS);
    expect(Buffer.from(saved.files![0]!.data, "base64").toString()).toBe(
      "conteúdo de u/2026/b.pdf",
    );
  });

  it("um ficheiro em falta ou acima do limite não impede a cópia dos outros", async () => {
    const read = async (path: string) => {
      if (path === "falta") throw new Error("não existe");
      return Buffer.alloc(path === "grande" ? 90 : 10);
    };
    const r = await readFiles(["a", "falta", "grande", "b"], read, 50);
    expect(r.files.map((f) => f.path)).toEqual(["a", "b"]);
    expect(r.skipped).toBe(2);
  });

  it("exige uma frase-chave com 16 caracteres", () => {
    expect(passphraseProblem(undefined)).toContain("em falta");
    expect(passphraseProblem("curta")).toContain("16");
    expect(passphraseProblem(PASS)).toBeNull();
  });
});
