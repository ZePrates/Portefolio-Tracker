/**
 * Base de dados em memória para testar as server functions que gravam (só testes).
 * Imita o suficiente do cliente do Supabase: filtros, ordenação, páginas, o corte
 * das 1000 linhas da API, chaves únicas e falhas provocadas (`failNext`).
 */
import { randomUUID } from "node:crypto";

export type FakeRow = Record<string, unknown>;
type Op = "select" | "insert" | "update" | "delete" | "upsert";
interface FakeError {
  code: string;
  message: string;
}
interface FakeResult {
  data: unknown;
  error: FakeError | null;
  count: number | null;
}

/** A API do Supabase devolve no máximo 1000 linhas por pedido. */
export const API_ROW_LIMIT = 1000;

const listOf = (text: string) =>
  text
    .replace(/^\(|\)$/g, "")
    .split(",")
    .map((s) => s.replace(/^"|"$/g, ""));

const compare = (a: unknown, b: unknown): number => {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const [x, y] = [String(a), String(b)];
  return x < y ? -1 : x > y ? 1 : 0;
};

class FakeQuery implements PromiseLike<FakeResult> {
  private op: Op = "select";
  private filters: Array<(r: FakeRow) => boolean> = [];
  private orders: Array<{ column: string; ascending: boolean }> = [];
  private payload: FakeRow[] = [];
  private conflict: string[] = [];
  private window: [number, number] | null = null;
  private mode: "many" | "single" | "maybe" = "many";
  private returning = false;
  private head = false;
  private counted = false;

  constructor(
    private readonly db: FakeSupabase,
    private readonly table: string,
  ) {}

  select(_columns?: string, options?: { count?: string; head?: boolean }) {
    this.returning = true;
    this.head = !!options?.head;
    this.counted = !!options?.count;
    return this;
  }
  insert(rows: FakeRow | FakeRow[]) {
    return this.write("insert", rows);
  }
  update(row: FakeRow) {
    return this.write("update", row);
  }
  upsert(rows: FakeRow | FakeRow[], options?: { onConflict?: string }) {
    this.conflict = (options?.onConflict ?? "id").split(",");
    return this.write("upsert", rows);
  }
  delete() {
    return this.write("delete", []);
  }
  private write(op: Op, rows: FakeRow | FakeRow[]) {
    this.op = op;
    this.returning = false;
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  private where(test: (r: FakeRow) => boolean) {
    this.filters.push(test);
    return this;
  }
  eq(column: string, value: unknown) {
    return this.where((r) => r[column] === value);
  }
  neq(column: string, value: unknown) {
    return this.where((r) => r[column] != null && r[column] !== value);
  }
  is(column: string, value: null) {
    return this.where((r) => (r[column] ?? null) === value);
  }
  in(column: string, values: readonly unknown[]) {
    return this.where((r) => values.includes(r[column]));
  }
  not(column: string, operator: string, value: unknown) {
    if (operator === "is") return this.where((r) => (r[column] ?? null) !== value);
    if (operator !== "in") throw new Error(`not.${operator} não está no fake.`);
    const values = listOf(String(value));
    return this.where((r) => !values.includes(String(r[column])));
  }
  gt(column: string, value: unknown) {
    return this.where((r) => r[column] != null && compare(r[column], value) > 0);
  }
  gte(column: string, value: unknown) {
    return this.where((r) => r[column] != null && compare(r[column], value) >= 0);
  }
  lt(column: string, value: unknown) {
    return this.where((r) => r[column] != null && compare(r[column], value) < 0);
  }
  lte(column: string, value: unknown) {
    return this.where((r) => r[column] != null && compare(r[column], value) <= 0);
  }
  ilike(column: string, pattern: string) {
    const text = pattern.replaceAll("%", "").toLowerCase();
    return this.where((r) =>
      String(r[column] ?? "")
        .toLowerCase()
        .includes(text),
    );
  }

  order(column: string, options?: { ascending?: boolean }) {
    this.orders.push({ column, ascending: options?.ascending ?? true });
    return this;
  }
  range(from: number, to: number) {
    this.window = [from, to];
    return this;
  }
  limit(n: number) {
    this.window = [0, n - 1];
    return this;
  }
  single() {
    this.mode = "single";
    return this;
  }
  maybeSingle() {
    this.mode = "maybe";
    return this;
  }

  then<A = FakeResult, B = never>(
    onfulfilled?: ((value: FakeResult) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve()
      .then(() => this.run())
      .then(onfulfilled, onrejected);
  }

  private run(): FakeResult {
    const failure = this.db.takeFailure(this.table, this.op);
    if (failure) return { data: null, error: failure, count: null };
    const rows = this.db.rows(this.table);
    const matches = (r: FakeRow) => this.filters.every((f) => f(r));
    let out: FakeRow[] = [];

    if (this.op === "select") {
      out = rows.filter(matches);
    } else if (this.op === "update") {
      out = rows.filter(matches);
      for (const r of out) Object.assign(r, structuredClone(this.payload[0]));
    } else if (this.op === "delete") {
      out = rows.filter(matches);
      this.db.tables[this.table] = rows.filter((r) => !out.includes(r));
    } else {
      const unique = this.op === "upsert" ? [this.conflict] : this.db.unique(this.table);
      const clash = (p: FakeRow) =>
        rows.find((r) => unique.some((key) => key.every((k) => p[k] != null && r[k] === p[k])));
      if (this.op === "insert" && this.payload.some(clash))
        return { data: null, error: { code: "23505", message: "duplicate key" }, count: null };
      // Como no Postgres: um só INSERT dá a mesma hora a todas as linhas, e nunca repetida.
      const now = this.db.nextTimestamp();
      for (const p of this.payload) {
        const existing = this.op === "upsert" ? clash(p) : undefined;
        if (existing) Object.assign(existing, structuredClone(p));
        const row = existing ?? {
          id: randomUUID(),
          created_at: now,
          ...structuredClone(p),
        };
        if (!existing) rows.push(row);
        out.push(row);
      }
    }

    const count = this.counted ? out.length : null;
    if (this.head) return { data: null, error: null, count };
    const sorted = [...out].sort((a, b) => {
      for (const o of this.orders) {
        const d = compare(a[o.column], b[o.column]);
        if (d !== 0) return o.ascending ? d : -d;
      }
      return 0;
    });
    const [from, to] = this.window ?? [0, Infinity];
    const page = structuredClone(sorted.slice(from, Math.min(to + 1, from + API_ROW_LIMIT)));
    if (this.mode === "many")
      return { data: this.op === "select" || this.returning ? page : null, error: null, count };
    if (page.length > 1 || (page.length === 0 && this.mode === "single"))
      return { data: null, error: { code: "PGRST116", message: "not a single row" }, count };
    return { data: page[0] ?? null, error: null, count };
  }
}

export class FakeSupabase {
  private failures: Array<{ table: string; op: Op; skip: number; error: FakeError }> = [];

  constructor(
    public tables: Record<string, FakeRow[]> = {},
    private readonly uniqueKeys: Record<string, string[][]> = {},
  ) {}

  from = (table: string) => new FakeQuery(this, table);

  private clock = 0;
  nextTimestamp(): string {
    this.clock = Math.max(this.clock + 1, Date.now());
    return new Date(this.clock).toISOString();
  }

  rows(table: string): FakeRow[] {
    return (this.tables[table] ??= []);
  }
  unique(table: string): string[][] {
    return this.uniqueKeys[table] ?? [];
  }
  /** Faz falhar a próxima operação deste tipo na tabela (ou a seguinte a `skip` operações). */
  failNext(table: string, op: Op, skip = 0): void {
    this.failures.push({ table, op, skip, error: { code: "57014", message: "falha simulada" } });
  }
  takeFailure(table: string, op: Op): FakeError | null {
    const i = this.failures.findIndex((f) => f.table === table && f.op === op);
    const failure = this.failures[i];
    if (!failure) return null;
    if (failure.skip > 0) {
      failure.skip -= 1;
      return null;
    }
    this.failures.splice(i, 1);
    return failure.error;
  }
}
