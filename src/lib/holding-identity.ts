import { companyNameKey, issuerNameKey } from "./exposure-display";
import { isValidIsin } from "./identifiers";
export interface HoldingIdentity {
  name: string;
  isin?: string | null | undefined;
  symbol?: string | null | undefined;
}
const symbolKey = (s?: string | null) => s?.trim().toUpperCase() || null;
const isinKey = (s?: string | null) => {
  const value = s?.trim().toUpperCase();
  return value && isValidIsin(value) ? value : null;
};

/**
 * Emitente de um ISIN dos EUA ou do Canadá: país + os 6 primeiros caracteres do
 * CUSIP, que identificam a empresa (os 2 seguintes identificam o título). Ex.:
 * Alphabet A (US02079K3059) e C (US02079K1079) → "US02079K".
 */
const cusipIssuer = (isin: string) => (/^(US|CA)/.test(isin) ? isin.slice(0, 8) : null);
/** Fora dos EUA e do Canadá: o mesmo nome no mesmo país do ISIN é a mesma empresa. */
const namedIssuer = (isin: string, name: string) => name && `${isin.slice(0, 2)}|${name}`;

/** Há pelo menos uma palavra em comum? Evita juntar empresas que só partilham o ticker. */
const shareWord = (a: string, b: string) => {
  const words = new Set(a.split(" "));
  return b.split(" ").some((w) => w.length > 1 && words.has(w));
};

/**
 * Mesma empresa? Usa o identificador mais forte presente dos dois lados. Com
 * ISIN em ambos, conta o emitente: as classes A e C (ou ordinárias e
 * preferenciais) são a mesma empresa. Quando só um lado tem ISIN, o ticker não
 * chega: KMB é a Kimberly-Clark em Nova Iorque e o Kotak Mahindra em Bombaim.
 */
export function sameHolding(a: HoldingIdentity, b: HoldingIdentity): boolean {
  const ai = isinKey(a.isin),
    bi = isinKey(b.isin);
  const an = companyNameKey(a.name),
    bn = companyNameKey(b.name);
  if (ai && bi) {
    if (ai === bi) return true;
    const issuer = cusipIssuer(ai);
    if (issuer && issuer === cusipIssuer(bi)) return true;
    const strict = issuerNameKey(a.name);
    return (
      !!strict &&
      strict === issuerNameKey(b.name) &&
      namedIssuer(ai, strict) === namedIssuer(bi, strict)
    );
  }
  const sameName = !!an && an === bn;
  const at = symbolKey(a.symbol),
    bt = symbolKey(b.symbol);
  if (at && bt) {
    if (at === bt) return ai || bi ? sameName || shareWord(an, bn) : true;
    // Tickers diferentes sem ISIN dos dois lados: bolsas diferentes da mesma empresa.
    return sameName && !!(ai || bi);
  }
  return sameName;
}
/** Index all aliases; fallback checks prevent merging different securities sharing a ticker/name. */
export function holdingIndex<T extends HoldingIdentity>(rows: T[]) {
  const aliases = (row: HoldingIdentity) => {
    const isin = isinKey(row.isin);
    const symbol = symbolKey(row.symbol);
    const name = companyNameKey(row.name);
    return [
      isin && `i:${isin}`,
      isin && cusipIssuer(isin) && `u:${cusipIssuer(isin)}`,
      symbol && `s:${symbol}`,
      name && `n:${name}`,
    ].filter((a): a is string => !!a);
  };
  const index = new Map<string, T[]>();
  for (const row of rows)
    for (const alias of aliases(row)) {
      const list = index.get(alias);
      if (list) list.push(row);
      else index.set(alias, [row]);
    }
  return (row: HoldingIdentity) => {
    for (const alias of aliases(row)) {
      const found = (index.get(alias) ?? []).find((candidate) => sameHolding(row, candidate));
      if (found) return found;
    }
    return undefined;
  };
}

/**
 * Chave da empresa (emitente) para um conjunto de títulos, partilhada pela
 * exposição por empresa e pela sobreposição entre ETFs.
 *
 * As gestoras publicam a mesma empresa de formas diferentes: a Vanguard junta
 * as classes da Alphabet numa linha com o ISIN da C; a iShares separa A e C; a
 * WisdomTree só dá o nome. Aprende-se com todas as linhas e resolve-se:
 * 1. pelo emitente do ISIN (CUSIP, ou nome + país do ISIN);
 * 2. sem ISIN, pelo emitente que tenha o mesmo ticker e o mesmo nome;
 * 3. só pelo nome, ou só pelo ticker, quando apontam para um único emitente.
 * Ambíguo fica em linha própria: nunca se atribui a uma empresa ao acaso.
 */
export function issuerResolver(rows: Iterable<HoldingIdentity>): (row: HoldingIdentity) => string {
  const parent = new Map<string, string>();
  const root = (k: string): string => {
    let r = k;
    while (parent.has(r)) r = parent.get(r)!;
    while (k !== r) {
      const next = parent.get(k)!;
      parent.set(k, r);
      k = next;
    }
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = root(a),
      rb = root(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const add = (m: Map<string, Set<string>>, k: string, v: string) => {
    const s = m.get(k);
    if (s) s.add(v);
    else m.set(k, new Set([v]));
  };

  const byStrictName = new Map<string, Set<string>>();
  const byName = new Map<string, Set<string>>();
  const byTicker = new Map<string, Set<string>>();
  const tickersOfName = new Map<string, Set<string>>();
  for (const row of rows) {
    const strict = issuerNameKey(row.name);
    const name = companyNameKey(row.name);
    const ticker = symbolKey(row.symbol);
    const isin = isinKey(row.isin);
    if (ticker && name) add(tickersOfName, name, ticker);
    if (!isin) continue;
    const node = `isin:${isin}`;
    const cusip = cusipIssuer(isin);
    const named = namedIssuer(isin, strict);
    if (cusip) union(node, `cusip:${cusip}`);
    if (named) union(node, `nome:${named}`);
    if (strict) add(byStrictName, strict, node);
    if (name) add(byName, name, node);
    if (ticker) add(byTicker, ticker, node);
  }
  const roots = (s: Set<string> | undefined) => new Set([...(s ?? [])].map(root));
  const only = (s: Set<string>) => (s.size === 1 ? [...s][0] : undefined);

  return (row) => {
    const isin = isinKey(row.isin);
    if (isin) return root(`isin:${isin}`);
    const name = companyNameKey(row.name);
    const ticker = symbolKey(row.symbol);
    const strict = roots(byStrictName.get(issuerNameKey(row.name)));
    const named = strict.size === 1 ? strict : roots(byName.get(name));
    const listed = roots(ticker ? byTicker.get(ticker) : undefined);
    const issuer =
      only(new Set([...listed].filter((r) => named.has(r)))) ?? only(named) ?? only(listed);
    if (issuer) return issuer;
    const alias = only(tickersOfName.get(name) ?? new Set());
    return ticker || alias ? `ticker:${ticker || alias}` : `name:${name}`;
  };
}
