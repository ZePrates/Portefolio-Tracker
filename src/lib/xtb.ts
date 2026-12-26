/**
 * Import do extrato XTB ("Cash Operations" / histórico de operações de caixa),
 * exportado em CSV (separador ";" ou ","). Lógica pura e testável.
 *
 * Colunas esperadas (nomes em inglês do export XTB): ID, Type, Time, Symbol,
 * Comment, Amount. "Amount" vem na moeda da conta (EUR) — por isso o câmbio
 * efetivo de cada operação é o real do broker, que é o que conta para o IRS.
 *
 *   Stock purchase  "OPEN BUY 5 @ 102.34"        Amount −… (custo em EUR)
 *   Stock sale      "CLOSE BUY 5 @ 110.00"       Amount +… (produto em EUR)
 *   DIVIDENT        "AAPL.US USD 0.2500/ SHR"    Amount +… (bruto em EUR)
 *   Withholding Tax "AAPL.US USD WHT 15%"        Amount −… (retenção em EUR)
 */

import { formatDatePt, formatQuantity, parseNumberPt } from "@/lib/format";
import { addDaysISO, isValidISODate, isoDateLisbon } from "@/lib/dates";
import { excelSerialToDate, type XlsxSheets } from "@/lib/xlsx";

export interface XtbTrade {
  sourceId: string;
  kind: "buy" | "sell";
  date: string;
  symbol: string;
  quantity: number;
  /** Preço por unidade na moeda do título (do comentário). */
  priceNative: number;
  /** Valor total em EUR (custo da compra ou produto da venda), positivo. */
  amountEur: number;
  /** Preço efetivo em EUR por unidade (inclui custos de conversão). */
  priceEur: number;
  /** Câmbio efetivo: 1 unidade nativa = x EUR. */
  fxRate: number;
}

export interface XtbDividend {
  sourceId: string;
  date: string;
  symbol: string;
  grossEur: number;
  taxEur: number;
  netEur: number;
  currency: string | null;
  perShareNative: number | null;
}

/** Dividendo que a XTB anulou com uma correção ("corr … from …"). */
export interface XtbReversal {
  symbol: string;
  /** Data do dividendo anulado (a de "from"), se a correção a indicar. */
  date: string | null;
  /** Bruto anulado. */
  amountEur: number;
  /** ID da operação original, se vier no mesmo extrato. */
  sourceId: string | null;
  /** Erro registado por o original não vir no extrato; sai se já estiver na app. */
  error: string | null;
}

export interface XtbParseResult {
  trades: XtbTrade[];
  dividends: XtbDividend[];
  ignored: Array<{ type: string; count: number }>;
  errors: Array<{ line: number; message: string }>;
  reversals?: XtbReversal[];
}

/** Divide uma linha CSV respeitando aspas. */
export function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function detectDelimiter(header: string): string {
  const counts = [";", ",", "\t"].map((d) => [d, header.split(d).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0]![0];
}

/** "02.01.2025 15:30:01" | "2025-01-02 15:30:01" | "02/01/2025" → "2025-01-02". */
export function parseXtbDate(value: string): string | null {
  const v = value.trim();
  let m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(v);
  if (m) {
    const iso = `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
    return isValidISODate(iso) ? iso : null;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) {
    const iso = `${m[1]}-${m[2]}-${m[3]}`;
    return isValidISODate(iso) ? iso : null;
  }
  return null;
}

/** "OPEN BUY 5 @ 10", "OPEN BUY 3/4 @ 48.00" (execução parcial) ou "OPEN BUY O.US 4 @ 53.75". */
const TRADE_RE =
  /(OPEN|CLOSE)\s+BUY\s+(?:[A-Z][A-Z0-9]*\.[A-Z]+\s+)?([\d.,]+)(?:\s*\/\s*([\d.,]+))?\s*@\s*([\d.,]+)/i;
const DIV_RE = /\b([A-Z]{3})\s+([\d.,]+)\s*\/\s*SHR/i;

const kindOf = (type: string): "buy" | "sell" | "dividend" | "withholding" | null => {
  const t = type.trim().toLowerCase();
  if (/purchase/.test(t)) return "buy";
  if (/sale|sell/.test(t)) return "sell";
  if (/^divid/.test(t)) return "dividend"; // "DIVIDENT" (sic) no export XTB
  if (/withholding/.test(t)) return "withholding";
  return null;
};

/** Uma linha das operações de caixa, já sem o formato do ficheiro (CSV ou Excel). */
export interface XtbRawRow {
  /** Linha no ficheiro (para mensagens de erro). */
  line: number;
  /** Nome do ficheiro, quando se juntam vários extratos. */
  file?: string;
  id: string;
  type: string;
  /** Data da operação (YYYY-MM-DD) ou null se for inválida. */
  date: string | null;
  symbol: string;
  comment: string;
  amount: number;
}

export interface XtbRowsResult {
  rows: XtbRawRow[];
  errors: Array<{ line: number; message: string }>;
}

/** Lê o CSV "Cash Operations" (formato antigo do export da XTB) para linhas. */
export function xtbRowsFromCsv(csv: string): XtbRowsResult {
  // Remove o BOM (U+FEFF) que o Excel acrescenta ao exportar CSV.
  const text = csv.charCodeAt(0) === 0xfeff ? csv.slice(1) : csv;
  const lines = text.split(/\r?\n/);
  const out: XtbRowsResult = { rows: [], errors: [] };

  const headerIdx = lines.findIndex(
    (l) => /\bid\b/i.test(l) && /\btype\b/i.test(l) && /amount/i.test(l),
  );
  if (headerIdx < 0) {
    out.errors.push({
      line: 0,
      message: "Cabeçalho não encontrado (esperado: ID, Type, Time, Symbol, Comment, Amount).",
    });
    return out;
  }
  const delimiter = detectDelimiter(lines[headerIdx]!);
  const header = splitCsvLine(lines[headerIdx]!, delimiter).map((h) => h.toLowerCase());
  const col = (...names: string[]) =>
    header.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));
  const idx = {
    id: col("id"),
    type: col("type"),
    time: col("time"),
    symbol: col("symbol", "ticker"),
    comment: col("comment"),
    amount: col("amount"),
  };
  if (Object.values(idx).some((i) => i < 0)) {
    out.errors.push({ line: headerIdx + 1, message: "Faltam colunas obrigatórias no cabeçalho." });
    return out;
  }

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    const cells = splitCsvLine(line, delimiter);
    const get = (k: keyof typeof idx) => cells[idx[k]] ?? "";
    out.rows.push({
      line: i + 1,
      id: get("id"),
      type: get("type"),
      date: parseXtbDate(get("time")),
      symbol: get("symbol").toUpperCase(),
      comment: get("comment"),
      amount: parseNumberPt(get("amount")),
    });
  }
  return out;
}

/** Conta XTB lida de um extrato em Excel (um ficheiro por conta). */
export interface XtbWorkbookAccount extends XtbRowsResult {
  account: string | null;
  /** Moeda da conta: os montantes das operações vêm nesta moeda. */
  currency: string;
}

/**
 * Lê o extrato da XTB em Excel (folhas "Cash Operations" e "Open Positions").
 * As horas vêm como número de série do Excel em UTC e passam a data de Lisboa.
 * A moeda da conta vem do resumo das posições abertas ou do nome do ficheiro
 * ("USD_51628579_….xlsx"); sem nenhuma das duas, assume EUR.
 */
export function xtbRowsFromWorkbook(sheets: XlsxSheets, fileName = ""): XtbWorkbookAccount {
  const out: XtbWorkbookAccount = { rows: [], errors: [], account: null, currency: "EUR" };
  const cash = Object.entries(sheets).find(([name]) => /cash\s*operations/i.test(name))?.[1];
  if (!cash) {
    out.errors.push({ line: 0, message: 'Folha "Cash Operations" não encontrada no Excel.' });
    return out;
  }
  const text = (v: string | null | undefined) => (v ?? "").trim();
  out.account = text(cash.find((r) => /account number/i.test(text(r[0])))?.[1]) || null;

  const summary = Object.entries(sheets).find(([name]) => /open\s*positions/i.test(name))?.[1];
  const fromSummary = summary
    ?.map((r) => text(r[3]).toUpperCase())
    .find((c) => /^[A-Z]{3}$/.test(c) && c !== "CUR");
  const fromName = /(?:^|[\\/_-])([A-Z]{3})_\d+/.exec(fileName)?.[1];
  out.currency = fromSummary ?? fromName ?? "EUR";

  const headerIdx = cash.findIndex(
    (r) => r.some((c) => /^type$/i.test(text(c))) && r.some((c) => /^amount$/i.test(text(c))),
  );
  if (headerIdx < 0) {
    out.errors.push({ line: 0, message: "Cabeçalho das operações de caixa não encontrado." });
    return out;
  }
  const header = cash[headerIdx]!.map((c) => text(c).toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const idx = {
    id: col("id"),
    type: col("type"),
    time: col("time"),
    symbol: col("ticker", "symbol"),
    comment: col("comment"),
    amount: col("amount"),
  };
  if (Object.values(idx).some((i) => i < 0)) {
    out.errors.push({ line: headerIdx + 1, message: "Faltam colunas obrigatórias no cabeçalho." });
    return out;
  }
  for (let i = headerIdx + 1; i < cash.length; i++) {
    const r = cash[i]!;
    const get = (k: keyof typeof idx) => text(r[idx[k]]);
    if (!get("type") && !get("id")) continue;
    const serial = Number(get("time"));
    const date =
      get("time") && Number.isFinite(serial)
        ? isoDateLisbon(excelSerialToDate(serial))
        : parseXtbDate(get("time"));
    out.rows.push({
      line: i + 1,
      id: get("id"),
      type: get("type"),
      date,
      symbol: get("symbol").toUpperCase(),
      comment: get("comment"),
      amount: Number(get("amount")),
    });
  }
  return out;
}

/** Compara IDs de operações da XTB pela ordem em que foram criadas ("99" < "100"). */
function compareIds(a: string, b: string): number {
  const x = Number(a);
  const y = Number(b);
  return Number.isFinite(x) && Number.isFinite(y) && x !== y ? x - y : a.localeCompare(b);
}

/**
 * Junta extratos da mesma moeda. Períodos sobrepostos repetem operações (o
 * mesmo ID), que só contam uma vez; e uma correção pode anular um dividendo que
 * veio noutro ficheiro, por isso as linhas têm de ser lidas em conjunto.
 */
export function mergeXtbRows(
  files: ReadonlyArray<{ name: string; rows: readonly XtbRawRow[] }>,
): XtbRawRow[] {
  const seen = new Set<string>();
  const out: XtbRawRow[] = [];
  for (const f of files) {
    for (const row of f.rows) {
      if (row.id) {
        const key = `${row.id}|${row.symbol}|${row.amount}`;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      out.push(files.length > 1 ? { ...row, file: f.name } : row);
    }
  }
  return out;
}

/**
 * Converte as linhas em movimentos e dividendos. Os montantes ficam na moeda
 * da conta (os campos `…Eur` só são euros numa conta em EUR — numa conta em
 * USD, `convertXtbToEur` converte-os depois).
 *
 * Execuções parciais da mesma ordem ("3/4" e "1/4", mesmo título, dia e
 * preço) juntam-se num único movimento com o ID mais baixo.
 */
export function parseXtbRows(rows: XtbRawRow[]): XtbParseResult {
  const result: XtbParseResult = { trades: [], dividends: [], ignored: [], errors: [] };
  const ignored = new Map<string, number>();
  const withholding: Array<{ id: string; key: string; amount: number; row: XtbRawRow }> = [];
  const rawDividends: Array<Omit<XtbDividend, "taxEur" | "netEur">> = [];
  const corrections: Array<{ row: XtbRawRow; from: string | null; amount: number }> = [];
  const reversals: XtbReversal[] = [];
  const fail = (row: XtbRawRow, message: string) => {
    const text = row.file ? `${row.file}: ${message}` : message;
    result.errors.push({ line: row.line, message: text });
    return text;
  };
  const partial = new Map<string, XtbTrade & { total: number }>();

  for (const row of rows) {
    const { type, id: sourceId, date, symbol, amount } = row;
    // Linha de totais no fim do export.
    if (!type || /^total/i.test(sourceId) || /^total/i.test(type)) continue;
    const kind = kindOf(type);
    // Retenção positiva = reembolso (ex.: "US Dividends Reclassification") ou a
    // anulação da retenção de um dividendo corrigido ("corr … from …"), não imposto pago.
    const label =
      kind === "withholding" && amount > 0
        ? `${type} (${/^\s*corr\b/i.test(row.comment) ? "correção" : "reembolso"})`
        : type;
    if (!kind || label !== type) {
      ignored.set(label, (ignored.get(label) ?? 0) + 1);
      continue;
    }
    if (!date || !Number.isFinite(amount) || !symbol || !sourceId) {
      const missing = [
        !date && "data",
        !Number.isFinite(amount) && "montante",
        !symbol && "símbolo",
        !sourceId && "ID",
      ].filter(Boolean);
      fail(row, `Linha inválida (${type}): falta ou não se lê ${missing.join(", ")}.`);
      continue;
    }

    if (kind === "buy" || kind === "sell") {
      const m = TRADE_RE.exec(row.comment);
      const quantity = m ? parseNumberPt(m[2]!) : Number.NaN;
      const orderTotal = m?.[3] ? parseNumberPt(m[3]) : null;
      const priceNative = m ? parseNumberPt(m[4]!) : Number.NaN;
      if (!(quantity > 0) || !(priceNative > 0)) {
        fail(row, `Comentário sem quantidade/preço: "${row.comment}".`);
        continue;
      }
      const amountEur = Math.abs(amount);
      const trade: XtbTrade = {
        sourceId,
        kind,
        date,
        symbol,
        quantity,
        priceNative,
        amountEur,
        priceEur: amountEur / quantity,
        fxRate: amountEur / (quantity * priceNative),
      };
      if (orderTotal && orderTotal > quantity) {
        const key = `${kind}|${symbol}|${date}|${priceNative}|${orderTotal}`;
        const prev = partial.get(key);
        if (prev && prev.quantity + quantity <= orderTotal + 1e-9) {
          prev.quantity += quantity;
          prev.amountEur += amountEur;
          prev.priceEur = prev.amountEur / prev.quantity;
          prev.fxRate = prev.amountEur / (prev.quantity * priceNative);
          if (Number(sourceId) < Number(prev.sourceId)) prev.sourceId = sourceId;
          if (prev.quantity >= orderTotal - 1e-9) partial.delete(key);
          continue;
        }
        const entry = { ...trade, total: orderTotal };
        partial.set(key, entry);
        result.trades.push(entry);
        continue;
      }
      result.trades.push(trade);
    } else if (kind === "withholding") {
      withholding.push({ id: sourceId, key: `${symbol}|${date}`, amount: Math.abs(amount), row });
    } else if (amount < 0) {
      // Correção ("corr NVO.US USD 1.2174/ SHR from 2026-04-08"): anula um dividendo já pago.
      const from = /\bfrom\s+(\d{4}-\d{2}-\d{2})/i.exec(row.comment)?.[1] ?? null;
      corrections.push({ row, from, amount: -amount });
    } else {
      const m = DIV_RE.exec(row.comment);
      rawDividends.push({
        sourceId,
        date,
        symbol,
        grossEur: Math.abs(amount),
        currency: m ? m[1]!.toUpperCase() : null,
        perShareNative: m ? parseNumberPt(m[2]!) : null,
      });
    }
  }
  // O total da ordem só serve para juntar as execuções.
  result.trades = result.trades.map((t) => {
    const { total: _total, ...trade } = t as XtbTrade & { total?: number };
    return trade;
  });

  // Cada correção anula o dividendo original (mesmo título e montante, na data
  // indicada em "from"); a retenção desse dividendo cai com ele.
  const cancelled = new Set<string>();
  for (const c of corrections) {
    const original = rawDividends.find(
      (d) =>
        d.symbol === c.row.symbol &&
        !cancelled.has(d.sourceId) &&
        Math.abs(d.grossEur - c.amount) < 0.005 &&
        (c.from ? d.date === c.from : true),
    );
    if (original) cancelled.add(original.sourceId);
    reversals.push({
      symbol: c.row.symbol,
      date: original?.date ?? c.from,
      amountEur: c.amount,
      sourceId: original?.sourceId ?? null,
      error: original
        ? null
        : fail(
            c.row,
            `Correção de dividendo sem o dividendo original (${c.row.symbol}${c.from ? ` de ${c.from}` : ""}).`,
          ),
    });
  }
  if (cancelled.size) {
    ignored.set("Dividend (correção + original anulado)", cancelled.size);
  }

  // Junta cada retenção ao seu dividendo: a XTB lança-a com o ID seguinte ao do
  // dividendo (um par por lote, quando o mesmo título paga várias linhas no
  // mesmo dia). Sem esse par, vai para um dividendo do mesmo título e data.
  const keyOf = (d: { symbol: string; date: string }) => `${d.symbol}|${d.date}`;
  const tax = new Map<string, number>();
  for (const w of withholding) {
    const prevId = /^\d+$/.test(w.id) ? String(Number(w.id) - 1) : null;
    const target =
      rawDividends.find((d) => d.sourceId === prevId && keyOf(d) === w.key) ??
      rawDividends.find((d) => keyOf(d) === w.key && !cancelled.has(d.sourceId)) ??
      rawDividends.find((d) => keyOf(d) === w.key);
    if (!target) {
      fail(w.row, `Retenção sem dividendo correspondente (${w.key.replace("|", " em ")}).`);
      continue;
    }
    tax.set(target.sourceId, (tax.get(target.sourceId) ?? 0) + w.amount);
  }
  for (const d of rawDividends) {
    if (cancelled.has(d.sourceId)) continue;
    const t = tax.get(d.sourceId) ?? 0;
    result.dividends.push({ ...d, taxEur: t, netEur: d.grossEur - t });
  }

  result.ignored = [...ignored.entries()].map(([type, count]) => ({ type, count }));
  if (reversals.length > 0) result.reversals = reversals;
  return result;
}

export function parseXtbCashOperations(csv: string): XtbParseResult {
  const { rows, errors } = xtbRowsFromCsv(csv);
  const result = parseXtbRows(rows);
  result.errors.unshift(...errors);
  return result;
}

/**
 * Converte para EUR um extrato de uma conta noutra moeda, ao câmbio de cada
 * dia (`rateOn(data)` = euros por 1 unidade da moeda da conta). Operações sem
 * câmbio conhecido saem para os erros, nunca com um valor inventado.
 */
export function convertXtbToEur(
  parsed: XtbParseResult,
  rateOn: (date: string) => number | null,
): XtbParseResult {
  const errors = [...parsed.errors];
  const trades: XtbTrade[] = [];
  for (const t of parsed.trades) {
    const rate = rateOn(t.date);
    if (!rate || !(rate > 0)) {
      errors.push({ line: 0, message: `Sem câmbio para ${t.symbol} em ${t.date}.` });
      continue;
    }
    const amountEur = t.amountEur * rate;
    trades.push({
      ...t,
      amountEur,
      priceEur: amountEur / t.quantity,
      fxRate: amountEur / (t.quantity * t.priceNative),
    });
  }
  const dividends: XtbDividend[] = [];
  for (const d of parsed.dividends) {
    const rate = rateOn(d.date);
    if (!rate || !(rate > 0)) {
      errors.push({ line: 0, message: `Sem câmbio para o dividendo de ${d.symbol} em ${d.date}.` });
      continue;
    }
    dividends.push({
      ...d,
      grossEur: d.grossEur * rate,
      taxEur: d.taxEur * rate,
      netEur: d.netEur * rate,
    });
  }
  const reversals = parsed.reversals?.map((x) => ({
    ...x,
    amountEur: x.amountEur * ((x.date && rateOn(x.date)) || 1),
  }));
  return { ...parsed, trades, dividends, errors, ...(reversals ? { reversals } : {}) };
}

/** Tipos de operação que indicam transferências de títulos entre contas XTB. */
export function hasStockTransfers(parsed: XtbParseResult): boolean {
  return parsed.ignored.some((i) => /transfer.*fee|stc/i.test(i.type));
}

/* ------------------------------------------------------------------ */
/* Correspondência de símbolos XTB → ativos da carteira               */
/* ------------------------------------------------------------------ */

/** Sufixos XTB → Yahoo. */
const XTB_TO_YAHOO: Readonly<Record<string, string>> = {
  US: "",
  UK: ".L",
  NL: ".AS",
  DE: ".DE",
  FR: ".PA",
  ES: ".MC",
  IT: ".MI",
  PT: ".LS",
  BE: ".BR",
  CH: ".SW",
  DK: ".CO",
  SE: ".ST",
  NO: ".OL",
  FI: ".HE",
  PL: ".WA",
  IE: ".IR",
};

export function xtbToYahoo(symbol: string): string {
  const s = symbol.trim().toUpperCase();
  const dot = s.lastIndexOf(".");
  if (dot < 0) return s;
  const suffix = XTB_TO_YAHOO[s.slice(dot + 1)];
  return suffix === undefined ? s : `${s.slice(0, dot)}${suffix}`;
}

export interface MatchableAsset {
  id: string;
  ticker: string | null;
  price_source?: string | null;
}

const baseOf = (s: string) => s.split(".")[0]!;

/**
 * Encontra o ativo de um símbolo XTB: símbolo Yahoo exato (do price_source ou
 * do ticker) e, na falta, o mesmo símbolo-base sem bolsa se for único.
 */
export function matchXtbSymbol(symbol: string, assets: MatchableAsset[]): string | null {
  const target = xtbToYahoo(symbol);
  const yahooOf = (a: MatchableAsset) =>
    (a.price_source?.startsWith("yahoo:")
      ? a.price_source.slice(6)
      : xtbToYahoo(a.ticker ?? "")
    ).toUpperCase();
  const exact = assets.filter(
    (a) => yahooOf(a) === target || (a.ticker ?? "").toUpperCase() === symbol.toUpperCase(),
  );
  if (exact.length === 1) return exact[0]!.id;
  const base = baseOf(target);
  const byBase = assets.filter(
    (a) => baseOf(yahooOf(a)) === base || baseOf((a.ticker ?? "").toUpperCase()) === base,
  );
  return byBase.length === 1 ? byBase[0]!.id : null;
}

/* ------------------------------------------------------------------ */
/* Plano de importação (puro): o que inserir, conciliar ou ignorar      */
/* ------------------------------------------------------------------ */

export interface ExistingTx {
  id: string;
  asset_id: string | null;
  type: string;
  quantity: number;
  price: number;
  fee?: number | null;
  traded_at: string;
  created_at?: string;
  source?: string | null;
  source_event_id?: string | null;
}

export interface ExistingDividend {
  id: string;
  asset_id: string | null;
  source: string;
  source_event_id: string | null;
  ex_date: string | null;
  payment_date_estimated: boolean;
  payment_date?: string | null;
  gross_amount?: number | null;
}

export type TradeAction =
  /** Movimento novo. */
  | "insert"
  /** Já existe um movimento manual igual: atualiza-o com os valores reais do broker. */
  | "reconcile"
  /** Já importado antes (mesmo ID XTB). */
  | "duplicate"
  /** Símbolo sem ativo correspondente na carteira. */
  | "unmatched"
  /** O livro do ativo ficaria inválido (ex.: vender mais do que se detém). */
  | "blocked";

export interface PlannedTrade {
  trade: XtbTrade;
  assetId: string | null;
  action: TradeAction;
  reconcileTxId?: string;
  reason?: string;
}

export type DividendAction = "insert" | "confirm" | "duplicate" | "unmatched";

export interface PlannedDividend {
  dividend: XtbDividend;
  assetId: string | null;
  action: DividendAction;
  /** Registo que este dividendo substitui: a estimativa do Yahoo ou o pagamento que a XTB anulou. */
  confirmDividendId?: string;
}

export interface XtbImportPlan {
  trades: PlannedTrade[];
  dividends: PlannedDividend[];
  unmatchedSymbols: string[];
  /** Avisos que pedem uma ação do utilizador (ex.: dividendo anulado ainda registado). */
  notices: string[];
  /** Erros de leitura que os registos já existentes na app resolvem. */
  resolvedErrors: string[];
  summary: Record<TradeAction | `dividend_${DividendAction}`, number>;
}

export const xtbEventId = (sourceId: string) => `xtb:${sourceId}`;

/**
 * Ativos cuja quantidade guardada não corresponde aos movimentos: ficam assim se
 * uma importação parar entre gravar os movimentos e recalcular a posição.
 */
export function staleAssets(
  transactions: readonly ExistingTx[],
  quantityOf: ReadonlyMap<string, number>,
): string[] {
  const held = new Map<string, number>();
  for (const t of transactions) {
    if (!t.asset_id) continue;
    const sign = t.type === "buy" ? 1 : -1;
    held.set(t.asset_id, (held.get(t.asset_id) ?? 0) + sign * Number(t.quantity));
  }
  return [...held]
    .filter(([id, qty]) => Math.abs(qty - (quantityOf.get(id) ?? 0)) > 1e-6)
    .map(([id]) => id);
}

/** Janela máxima entre ex-date (Yahoo) e pagamento (XTB) para os associar. */
const DIVIDEND_MATCH_DAYS = 75;
/** Prazo em que a XTB volta a pagar um dividendo que anulou. */
const REPAYMENT_DAYS = 45;
/** Diferença de dias em que um movimento manual igual pode ser o mesmo. */
const LOOKALIKE_DAYS = 3;

export function planXtbImport(input: {
  parsed: XtbParseResult;
  assets: MatchableAsset[];
  existingTransactions: ExistingTx[];
  existingDividends: ExistingDividend[];
  /** Valida o livro resultante de um ativo; lança com a razão se for inválido. */
  validateLedger: (entries: ExistingTx[]) => void;
}): XtbImportPlan {
  const { parsed, assets, existingTransactions, existingDividends } = input;
  const symbolToAsset = new Map<string, string | null>();
  const assetFor = (symbol: string) => {
    if (!symbolToAsset.has(symbol)) symbolToAsset.set(symbol, matchXtbSymbol(symbol, assets));
    return symbolToAsset.get(symbol) ?? null;
  };

  const importedTx = new Map(
    existingTransactions
      .filter((t) => t.source_event_id)
      .map((t) => [t.source_event_id!, t] as const),
  );
  const usedManual = new Set<string>();

  const trades: PlannedTrade[] = parsed.trades
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || compareIds(a.sourceId, b.sourceId))
    .map((trade): PlannedTrade => {
      const assetId = assetFor(trade.symbol);
      if (!assetId) return { trade, assetId, action: "unmatched" };
      const imported = importedTx.get(xtbEventId(trade.sourceId));
      if (imported) {
        const before = Number(imported.quantity);
        return {
          trade,
          assetId,
          action: "duplicate",
          // Extrato tirado a meio de uma ordem: as execuções seguintes juntam-se a esta.
          ...(Math.abs(before - trade.quantity) > 1e-6
            ? {
                reason: `Já importado com ${formatQuantity(before)} un., mas o extrato tem agora ${formatQuantity(trade.quantity)}. Corrige o movimento à mão.`,
              }
            : {}),
        };
      }
      const manual = existingTransactions.find(
        (t) =>
          t.asset_id === assetId &&
          !t.source_event_id &&
          !usedManual.has(t.id) &&
          t.type === trade.kind &&
          t.traded_at.slice(0, 10) === trade.date &&
          Math.abs(Number(t.quantity) - trade.quantity) < 1e-6,
      );
      if (manual) {
        usedManual.add(manual.id);
        return { trade, assetId, action: "reconcile", reconcileTxId: manual.id };
      }
      const lookalike = existingTransactions.find(
        (t) =>
          t.asset_id === assetId &&
          !t.source_event_id &&
          !usedManual.has(t.id) &&
          t.type === trade.kind &&
          t.traded_at.slice(0, 10) >= addDaysISO(trade.date, -LOOKALIKE_DAYS) &&
          t.traded_at.slice(0, 10) <= addDaysISO(trade.date, LOOKALIKE_DAYS) &&
          Math.abs(Number(t.quantity) - trade.quantity) < 1e-6,
      );
      return {
        trade,
        assetId,
        action: "insert",
        ...(lookalike
          ? {
              reason: `Tens um movimento manual igual a ${formatDatePt(lookalike.traded_at)}. Se for o mesmo, apaga-o para não contar a dobrar.`,
            }
          : {}),
      };
    });

  // Valida o livro de cada ativo afetado com as alterações propostas.
  const writes = (t: PlannedTrade) => t.action === "insert" || t.action === "reconcile";
  const affected = new Set(trades.filter(writes).map((t) => t.assetId!));
  for (const assetId of affected) {
    const mine = trades.filter((t) => t.assetId === assetId && writes(t));
    const reconciled = new Map(
      mine.filter((t) => t.reconcileTxId).map((t) => [t.reconcileTxId!, t.trade] as const),
    );
    const entries: ExistingTx[] = existingTransactions
      .filter((t) => t.asset_id === assetId)
      .map((t) => {
        const r = reconciled.get(t.id);
        return r ? { ...t, price: r.priceEur, fee: 0 } : t;
      });
    // Dentro do mesmo dia valem a ordem dos IDs da XTB e, antes deles, o que já existe.
    mine.forEach((t, i) => {
      if (t.action !== "insert") return;
      entries.push({
        id: xtbEventId(t.trade.sourceId),
        asset_id: assetId,
        type: t.trade.kind,
        quantity: t.trade.quantity,
        price: t.trade.priceEur,
        fee: 0,
        traded_at: t.trade.date,
        created_at: `9999-${String(i).padStart(6, "0")}`,
      });
    });
    try {
      input.validateLedger(entries);
    } catch (e) {
      const reason = e instanceof Error ? e.message : "Livro inválido.";
      for (const t of mine) {
        t.action = "blocked";
        t.reason = reason;
        delete t.reconcileTxId;
      }
    }
  }

  const importedDiv = new Set(existingDividends.map((d) => d.source_event_id).filter(Boolean));
  const usedEstimated = new Set<string>();
  // Lotes do mesmo título pagos no mesmo dia: só o primeiro confirma a
  // estimativa (que passa a esse lote); os outros entram como dividendos
  // novos, em vez de confirmarem a estimativa do mês anterior.
  const confirmedOn = new Set<string>();
  const dividends: PlannedDividend[] = parsed.dividends.map((dividend): PlannedDividend => {
    const assetId = assetFor(dividend.symbol);
    if (!assetId) return { dividend, assetId, action: "unmatched" };
    if (importedDiv.has(xtbEventId(dividend.sourceId))) {
      // Os outros lotes deste dia também são novos (importação que ficou a meio).
      confirmedOn.add(`${assetId}|${dividend.date}`);
      return { dividend, assetId, action: "duplicate" };
    }
    const from = new Date(`${dividend.date}T00:00:00Z`);
    from.setUTCDate(from.getUTCDate() - DIVIDEND_MATCH_DAYS);
    const fromIso = from.toISOString().slice(0, 10);
    const lotKey = `${assetId}|${dividend.date}`;
    if (confirmedOn.has(lotKey)) return { dividend, assetId, action: "insert" };
    const candidate = existingDividends
      .filter(
        (d) =>
          d.asset_id === assetId &&
          // Qualquer registo do Yahoo (mesmo com a data de pagamento já corrigida)
          // é uma estimativa que o extrato substitui; senão ficava em duplicado.
          (d.payment_date_estimated || d.source === "yahoo") &&
          !usedEstimated.has(d.id) &&
          d.ex_date != null &&
          d.ex_date <= dividend.date &&
          d.ex_date >= fromIso,
      )
      .sort((a, b) => (b.ex_date ?? "").localeCompare(a.ex_date ?? ""))[0];
    if (candidate) {
      usedEstimated.add(candidate.id);
      confirmedOn.add(lotKey);
      return { dividend, assetId, action: "confirm", confirmDividendId: candidate.id };
    }
    return { dividend, assetId, action: "insert" };
  });

  // Dividendos que a XTB anulou e que já estavam na app: o pagamento novo passa
  // a ocupar o registo antigo; sem pagamento novo, fica o aviso.
  const notices: string[] = [];
  const resolvedErrors: string[] = [];
  const reversedIds = new Set<string>();
  for (const rev of parsed.reversals ?? []) {
    const assetId = assetFor(rev.symbol);
    if (!assetId) continue;
    const old = existingDividends.find(
      (d) =>
        !reversedIds.has(d.id) &&
        (rev.sourceId
          ? d.source_event_id === xtbEventId(rev.sourceId)
          : d.source === "xtb" &&
            d.asset_id === assetId &&
            rev.date != null &&
            d.payment_date?.slice(0, 10) === rev.date &&
            Math.abs(Number(d.gross_amount) - rev.amountEur) < 0.02),
    );
    if (!old) {
      // A anulação já foi tratada numa importação anterior.
      continue;
    }
    reversedIds.add(old.id);
    if (rev.error) resolvedErrors.push(rev.error);
    const from = rev.date ?? old.payment_date?.slice(0, 10) ?? null;
    const repaid = dividends
      .filter(
        (p) =>
          p.assetId === assetId &&
          p.action === "insert" &&
          from != null &&
          p.dividend.date >= from &&
          p.dividend.date <= addDaysISO(from, REPAYMENT_DAYS),
      )
      .sort(
        (a, b) =>
          a.dividend.date.localeCompare(b.dividend.date) ||
          Math.abs(a.dividend.grossEur - rev.amountEur) -
            Math.abs(b.dividend.grossEur - rev.amountEur),
      )[0];
    if (repaid) {
      repaid.action = "confirm";
      repaid.confirmDividendId = old.id;
    } else {
      notices.push(
        `${rev.symbol}: a XTB anulou o dividendo${from ? ` de ${formatDatePt(from)}` : ""}, que continua registado na app. Apaga-o em Dividendos para não contar a dobrar.`,
      );
    }
  }

  const count = (rows: Array<{ action: string }>, a: string) =>
    rows.filter((r) => r.action === a).length;
  return {
    trades,
    dividends,
    unmatchedSymbols: [...symbolToAsset.entries()]
      .filter(([, v]) => v == null)
      .map(([k]) => k)
      .sort(),
    notices,
    resolvedErrors,
    summary: {
      insert: count(trades, "insert"),
      reconcile: count(trades, "reconcile"),
      duplicate: count(trades, "duplicate"),
      unmatched: count(trades, "unmatched"),
      blocked: count(trades, "blocked"),
      dividend_insert: count(dividends, "insert"),
      dividend_confirm: count(dividends, "confirm"),
      dividend_duplicate: count(dividends, "duplicate"),
      dividend_unmatched: count(dividends, "unmatched"),
    },
  };
}
