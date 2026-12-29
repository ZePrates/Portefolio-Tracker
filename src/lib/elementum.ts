/**
 * Extrato da Elementum (metais em custódia) — lógica pura, testável.
 *
 * O portal não exporta CSV: o extrato é a página do depósito guardada em PDF
 * no telemóvel. Cada movimento é uma linha com a data que, aberta, mostra
 * descrição, valor, preço por grama, gramas e saldo. As linhas fechadas só
 * trazem a data; o saldo do portal diz se ficou alguma coisa por registar.
 */
import { isValidISODate } from "@/lib/dates";

export type ElementumKind = "buy" | "storage" | "info" | "unknown";

export interface ElementumRow {
  date: string;
  kind: ElementumKind;
  description: string;
  /** Valor em EUR (compra: ágio incluído). */
  amount: number | null;
  pricePerGram: number | null;
  /** Gramas que entram (+) ou saem (−). */
  grams: number | null;
  /** Saldo do depósito depois do movimento. */
  balance: number | null;
  /** Ágio da compra (fração). */
  premiumRate: number | null;
}

export interface ElementumStatement {
  /** Referência do depósito (ex.: "1234-CH567"). */
  depositRef: string | null;
  metal: "Prata" | "Ouro" | null;
  /** Gramas em armazenamento que o portal mostra no topo. */
  gramsHeld: number | null;
  rows: ElementumRow[];
  /** Datas das linhas que estavam fechadas no PDF. */
  collapsed: string[];
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

/** "+ 1.234,56" → 1234.56; vazio ou ilegível → null. */
export function parseElementumNumber(text: string): number | null {
  const s = text.replace(/\s/g, "").replace(/[−–]/g, "-");
  if (!/^[+-]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(s)) return null;
  return Number(s.replace(/\./g, "").replace(",", "."));
}

const FIELDS = [
  { key: "description", pattern: /^Descri[çc][ãa]o da Reserva\s*(.*)$/i },
  { key: "amount", pattern: /^Valor €\s*(.*)$/i },
  { key: "pricePerGram", pattern: /^Fixa[çc][ãa]o de pre[çc]o por grama €\s*(.*)$/i },
  { key: "grams", pattern: /^Alterar \(g\)\s*(.*)$/i },
  { key: "balance", pattern: /^Situa[çc][ãa]o ac?tual \(g\)\s*(.*)$/i },
] as const;
type FieldKey = (typeof FIELDS)[number]["key"];

const DATE_LINE = /^[-+−–]?\s*(\d{2})\.(\d{2})\.(\d{4})\s*[-+−–]?$/;
/** Cabeçalhos e rodapés que se repetem em cada página, a meio dos movimentos. */
const NOISE = /^(Data|[▲▼\s]+|Data [▲▼\s]+|Copyright ©.*)$/i;

function kindOf(description: string, grams: number | null): ElementumKind {
  const d = fold(description);
  const isStorage = d.includes("taxa de armazenamento");
  const isBuy = /^compra de /.test(d);
  if (isStorage) return grams != null && grams < 0 ? "storage" : "unknown";
  if (isBuy) return grams != null && grams > 0 ? "buy" : "unknown";
  // Pagamentos recebidos e faturas das compras não mexem nos gramas.
  return grams == null && /pagamento|fatura/.test(d) ? "info" : "unknown";
}

export function parseElementumText(text: string): ElementumStatement {
  const lines = text
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const out: ElementumStatement = {
    depositRef: /\b\d{3,6}-[A-Z]{2}\d{3}\b/.exec(text)?.[0] ?? null,
    metal: null,
    gramsHeld: null,
    rows: [],
    collapsed: [],
  };
  const header = fold(lines.slice(0, 5).join(" "));
  if (/prata|argentum/.test(header)) out.metal = "Prata";
  else if (/ouro|aurora/.test(header)) out.metal = "Ouro";

  let current: { date: string; fields: Partial<Record<FieldKey, string>> } | null = null;
  let last: FieldKey | null = null;
  const close = () => {
    if (!current) return;
    const { date, fields } = current;
    current = null;
    last = null;
    if (Object.keys(fields).length === 0) {
      out.collapsed.push(date);
      return;
    }
    const description = fields.description ?? "";
    const num = (key: FieldKey) => parseElementumNumber(fields[key] ?? "");
    const grams = num("grams");
    const premium = /[áa]gio\s*\*?\s*(\d+(?:[.,]\d+)?)\s*%/i.exec(description)?.[1];
    // Um valor que está lá mas não se lê não pode passar por "sem gramas".
    const unreadable = (["amount", "pricePerGram", "grams", "balance"] as const).some(
      (k) => !!fields[k] && num(k) == null,
    );
    out.rows.push({
      date,
      kind: unreadable ? "unknown" : kindOf(description, grams),
      description,
      amount: num("amount"),
      pricePerGram: num("pricePerGram"),
      grams,
      balance: num("balance"),
      premiumRate: premium ? Number(premium.replace(",", ".")) / 100 : null,
    });
  };

  lines.forEach((line, i) => {
    if (/^Armazenamento real/i.test(line)) {
      const value = /([\d.,]+) ?g$/.exec(line) ?? /^([\d.,]+) ?g$/.exec(lines[i + 1] ?? "");
      if (value) out.gramsHeld = parseElementumNumber(value[1]!);
      return;
    }
    const d = DATE_LINE.exec(line);
    if (d) {
      close();
      const date = `${d[3]}-${d[2]}-${d[1]}`;
      if (isValidISODate(date)) current = { date, fields: {} };
      return;
    }
    if (/^Mostrando os registos/i.test(line)) {
      close();
      return;
    }
    if (!current || NOISE.test(line)) return;
    for (const f of FIELDS) {
      const m = f.pattern.exec(line);
      if (!m) continue;
      current.fields[f.key] = m[1]!.trim();
      last = f.key;
      return;
    }
    // Descrição comprida que passou para a linha seguinte.
    if (last === "description") current.fields.description += ` ${line}`;
  });
  close();
  return out;
}

export interface ElementumExisting {
  buys: Array<{ id: string; date: string; grams: number; amount: number }>;
  fees: Array<{ id: string; date: string; grams: number; amount: number }>;
  /** Gramas detidos segundo o livro de movimentos. */
  gramsHeld: number;
  /** Data do último movimento registado na app (compra, venda ou taxa). */
  lastDate: string | null;
}

export type ElementumAction = "insert" | "duplicate" | "review";

export interface ElementumPlannedRow {
  row: ElementumRow;
  action: ElementumAction;
  reason: string | null;
}

export interface ElementumPlan {
  depositRef: string;
  assetId: string;
  assetName: string;
  rows: ElementumPlannedRow[];
  summary: { buys: number; fees: number; duplicate: number; review: number };
  /** Pagamentos e faturas, que não mexem nos gramas. */
  ignored: number;
  /** Datas de linhas fechadas no PDF, sem movimento conhecido nesse dia. */
  collapsed: string[];
  /** Saldo do portal contra o da app depois de importar (null = não comparável). */
  balance: { portal: number; app: number; ok: boolean } | null;
}

const DAY = 86_400_000;
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
/** Registos à mão podem levar a data em que foram feitos, não a do portal. */
const SAME_MOVE_DAYS = 7;
/** Um movimento do mesmo tipo tão próximo, mas com outros valores, é para rever. */
const SUSPECT_DAYS = 3;
const GRAM_TOLERANCE = 0.015;
const EUR_TOLERANCE = 0.011;

/** O portal arredonda cada linha ao centésimo de grama: a diferença acumula-se. */
export function balanceTolerance(movements: number): number {
  return Math.max(0.05, movements * 0.01);
}

/** Junta vários PDF do mesmo depósito (páginas do histórico) sem repetir linhas. */
export function mergeStatements(list: ElementumStatement[]): ElementumStatement {
  const newest = (s: ElementumStatement) =>
    [...s.rows.map((r) => r.date), ...s.collapsed].sort().at(-1) ?? "";
  const byAge = [...list].sort((a, b) => newest(b).localeCompare(newest(a)));
  const seen = new Set<string>();
  const rows = byAge
    .flatMap((s) => {
      // Duas linhas iguais no MESMO ficheiro são dois movimentos; entre ficheiros, é a mesma.
      const nth = new Map<string, number>();
      return s.rows.map((r) => {
        const key = [r.date, r.description, r.amount, r.grams, r.balance].join("|");
        const n = (nth.get(key) ?? 0) + 1;
        nth.set(key, n);
        return { r, key: `${key}#${n}` };
      });
    })
    .filter(({ key }) => !seen.has(key) && seen.add(key))
    .map(({ r }) => r);
  const open = new Set(rows.map((r) => r.date));
  return {
    depositRef: byAge[0]?.depositRef ?? null,
    metal: byAge.find((s) => s.metal)?.metal ?? null,
    gramsHeld: byAge[0]?.gramsHeld ?? null,
    rows,
    collapsed: [...new Set(byAge.flatMap((s) => s.collapsed))].filter(
      (d) => list.length === 1 || !open.has(d),
    ),
  };
}

/** Motivo para não gravar uma linha tal como está (null = pode entrar). */
function problemWith(row: ElementumRow, today: string): string | null {
  if (row.kind === "unknown") return "Movimento que a app não reconhece: regista-o à mão.";
  const { amount, grams, pricePerGram } = row;
  if (!amount || !grams || !pricePerGram) return "Faltam valores nesta linha do PDF.";
  if (row.date > today) return "A data está no futuro.";
  if (Math.abs(Math.abs(grams) * pricePerGram - amount) > Math.max(0.05, amount * 0.01))
    return "Gramas × preço não dá o valor: a linha pode ter sido mal lida.";
  if (row.kind === "buy" && row.premiumRate == null) return "Não se lê o ágio da compra.";
  return null;
}

export function planElementumImport(input: {
  statement: ElementumStatement;
  asset: { id: string; name: string };
  existing: ElementumExisting;
  today: string;
}): ElementumPlan {
  const { statement, asset, existing, today } = input;
  const used = new Set<string>();
  const moves = statement.rows
    .filter((r) => r.kind !== "info")
    .sort((a, b) => a.date.localeCompare(b.date));
  const poolOf = (r: ElementumRow) =>
    r.kind === "buy" ? existing.buys : r.kind === "storage" ? existing.fees : [];
  const take = (r: ElementumRow, days: number, sameValues: boolean) => {
    const hit = poolOf(r)
      .filter(
        (e) =>
          !used.has(e.id) &&
          daysApart(e.date, r.date) <= days &&
          (!sameValues ||
            (Math.abs(e.grams - Math.abs(r.grams ?? 0)) <= GRAM_TOLERANCE &&
              Math.abs(e.amount - (r.amount ?? 0)) <= EUR_TOLERANCE)),
      )
      .sort((a, b) => daysApart(a.date, r.date) - daysApart(b.date, r.date))[0];
    if (hit) used.add(hit.id);
    return hit;
  };

  // Primeiro os iguais; só depois se procuram parecidos entre os que sobram.
  const duplicates = new Set(moves.filter((r) => take(r, SAME_MOVE_DAYS, true)));
  const rows = moves.map((row): ElementumPlannedRow => {
    if (duplicates.has(row)) return { row, action: "duplicate", reason: null };
    const problem = problemWith(row, today);
    if (problem) return { row, action: "review", reason: problem };
    if (take(row, SUSPECT_DAYS, false))
      return {
        row,
        action: "review",
        reason: "Já há um registo destes dias com outros valores. Corrige-o ou apaga-o primeiro.",
      };
    return { row, action: "insert", reason: null };
  });

  const inserts = rows.filter((r) => r.action === "insert").map((r) => r.row);
  const known = new Set([...existing.buys, ...existing.fees].map((e) => e.date));
  const newest = [...statement.rows.map((r) => r.date), ...statement.collapsed].sort().at(-1);
  // Um PDF anterior ao último registo da app já não mostra o saldo de hoje.
  const comparable =
    statement.gramsHeld != null &&
    !!newest &&
    (existing.lastDate == null || existing.lastDate <= newest);
  const app = existing.gramsHeld + inserts.reduce((s, r) => s + r.grams!, 0);
  const movements = existing.buys.length + existing.fees.length + inserts.length;
  return {
    depositRef: statement.depositRef ?? "",
    assetId: asset.id,
    assetName: asset.name,
    rows: rows.reverse(),
    summary: {
      buys: inserts.filter((r) => r.kind === "buy").length,
      fees: inserts.filter((r) => r.kind === "storage").length,
      duplicate: rows.filter((r) => r.action === "duplicate").length,
      review: rows.filter((r) => r.action === "review").length,
    },
    ignored: statement.rows.filter((r) => r.kind === "info").length,
    collapsed: statement.collapsed.filter((d) => !known.has(d)),
    balance: comparable
      ? {
          portal: statement.gramsHeld!,
          app,
          ok: Math.abs(app - statement.gramsHeld!) <= balanceTolerance(movements),
        }
      : null,
  };
}

/** Identificador estável de uma compra; a segunda do mesmo dia leva ":2". */
export function elementumBuyEventId(ref: string, date: string, taken: Set<string>): string {
  const base = `elementum:${ref}:buy:${date}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}:${n}`;
  taken.add(id);
  return id;
}
