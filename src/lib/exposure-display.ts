import type { Slice } from "@/lib/exposure-types";
import { countryNamePt, formatPct } from "@/lib/format";
import { compareValues, type SortDir, type SortValue } from "@/lib/table";

/** Nomes antigos que algumas gestoras ainda publicam. */
const FORMER_NAMES: Record<string, string> = { google: "alphabet", facebook: "meta platforms" };

const LEGAL_FORMS =
  "inc|incorporated|corp|corporation|plc|pcl|ag|ab|asa|oyj|spa|sa|nv|se|ltd|co|limited|company";
const JURISDICTION = new RegExp(`\\b(${LEGAL_FORMS})/(the|[a-z][a-z ]+)$`);
const SHARE_LETTER = new RegExp(`\\b(${LEGAL_FORMS})\\s+[a-h]$`);
const LEGAL_FORM = new RegExp(`\\b(the|${LEGAL_FORMS})\\b`, "g");

// As listas das gestoras têm milhares de linhas e repetem os mesmos nomes.
const issuerNames = new Map<string, string>();
const companyNames = new Map<string, string>();
const remember = (cache: Map<string, string>, name: string, key: string) => {
  if (cache.size > 30_000) cache.clear();
  cache.set(name, key);
  return key;
};

/**
 * Nome do emitente, para comparar fontes diferentes: sem acentos, pontuação,
 * forma jurídica, classe de ações ("CLASS A", "-B SHS", "NON VOTING PREF") nem
 * os sufixos da Bloomberg ("Co/The", "Inc/NJ"). Mantém "holding" e "reit",
 * porque distinguem empresas cotadas diferentes (Otsuka Corp e Otsuka Holdings;
 * Keppel e Keppel REIT).
 */
export function issuerNameKey(name: string): string {
  const known = issuerNames.get(name);
  if (known !== undefined) return known;
  let key = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim()
    .replace(JURISDICTION, "$1")
    .replace(/\ba\/s\b/g, " ")
    .replace(/\s*-\s*[a-h]$/, "")
    .replace(/[-/&]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .replace(/\bnon voting\b.*$/, "")
    .replace(/\b(class|series|cl)\s+[a-z0-9]\b/g, "")
    .replace(/\b[a-z]\s+shs?\b|\bord(inary)?\s+(shs?|shares?)\b/g, "")
    .replace(/\b(s\d\s+)?pref(erred|erence)?\b|\breg(istered)?$/g, "")
    .trim()
    .replace(SHARE_LETTER, "$1")
    .replace(/\b(adr|gdr)\b/g, "")
    .replace(LEGAL_FORM, "")
    .replace(/\bholdings\b/g, "holding")
    .replace(/\s+/g, " ")
    .trim();
  key = FORMER_NAMES[key] ?? key;
  return remember(issuerNames, name, key);
}

/** Como `issuerNameKey`, também sem "holding" nem "reit": para procurar, não para juntar. */
export function companyNameKey(name: string): string {
  const known = companyNames.get(name);
  if (known !== undefined) return known;
  const key = issuerNameKey(name)
    .replace(/\b(holding|reit)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return remember(companyNames, name, key);
}

export function readableCompanyName(name: string): string {
  if (name !== name.toUpperCase()) return name;
  const acronyms = new Set([
    "ASML",
    "SAP",
    "AMD",
    "IBM",
    "TSMC",
    "HSBC",
    "UBS",
    "BMW",
    "AT&T",
    "BP",
    "3M",
    "ABB",
    "SSE",
    "BHP",
  ]);
  return name
    .split(/\s+/)
    .map((word) => (acronyms.has(word) ? word : word.charAt(0) + word.slice(1).toLowerCase()))
    .join(" ");
}

export const exposurePct = (value: number) => formatPct(value, Math.abs(value) < 1 ? 2 : 1);

export function exposureEUR(value: number, hidden = false): string {
  if (hidden) return "••••";
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("de-DE", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: Math.abs(value) > 1000 ? 0 : 2,
    maximumFractionDigits: Math.abs(value) > 1000 ? 0 : 2,
  }).format(value);
}

const sectors: Record<string, string> = {
  technology: "Tecnologia",
  informationtechnology: "Tecnologia",
  finance: "Financeiro",
  financials: "Financeiro",
  financialservices: "Financeiro",
  financeiro: "Financeiro",
  healthcare: "Saúde",
  saude: "Saúde",
  industrials: "Indústria",
  industria: "Indústria",
  consumercyclical: "Consumo cíclico",
  consumercyclicals: "Consumo cíclico",
  consumociclico: "Consumo cíclico",
  consumerdiscretionary: "Consumo cíclico",
  consumodiscricionario: "Consumo cíclico",
  consumerdefensive: "Consumo não cíclico",
  consumernoncyclicals: "Consumo não cíclico",
  consumernoncyclical: "Consumo não cíclico",
  consumerstaples: "Consumo não cíclico",
  consumodefensivo: "Consumo não cíclico",
  consumonaociclico: "Consumo não cíclico",
  consumobasico: "Consumo não cíclico",
  communicationservices: "Comunicações",
  comunicacoes: "Comunicações",
  nonenergymaterials: "Materiais",
  basicmaterials: "Materiais",
  materials: "Materiais",
  energy: "Energia",
  utilities: "Utilities",
  servicospublicos: "Utilities",
  realestate: "Imobiliário",
  imobiliario: "Imobiliário",
  other: "Outros",
  others: "Outros",
  outros: "Outros",
  noncorporate: "Outros",
  cash: "Liquidez e derivados",
  cashandderivatives: "Liquidez e derivados",
  cashandorderivatives: "Liquidez e derivados",
  futures: "Liquidez e derivados",
  fx: "Liquidez e derivados",
  derivatives: "Liquidez e derivados",
  cashederivados: "Liquidez e derivados",
  liquidezederivados: "Liquidez e derivados",
  moneymarket: "Liquidez e derivados",
};
export function exposureSector(raw: string): string {
  const key = raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  return sectors[key] ?? raw;
}

export function exposureCountry(raw: string): string {
  const aliases: Record<string, string> = {
    us: "United States",
    usa: "United States",
    "united states of america": "United States",
    uk: "United Kingdom",
    "great britain": "United Kingdom",
    korea: "South Korea",
    "korea (south)": "South Korea",
    "korea, republic of": "South Korea",
    "european union": "União Europeia",
    "russian federation": "Rússia",
    kuwait: "Kuwait",
    romania: "Roménia",
    iceland: "Islândia",
    "cayman islands": "Ilhas Caimão",
    "czech republic": "Chéquia",
    czechia: "Chéquia",
    malaysia: "Malásia",
    philippines: "Filipinas",
    turkey: "Turquia",
    "united arab emirates": "Emirados Árabes Unidos",
    "new zealand": "Nova Zelândia",
    chile: "Chile",
    argentina: "Argentina",
    colombia: "Colômbia",
    peru: "Peru",
    hungary: "Hungria",
    greece: "Grécia",
    egypt: "Egito",
    russia: "Rússia",
    other: "Outros",
    others: "Outros",
    cash: "Liquidez e derivados",
    "cash and derivatives": "Liquidez e derivados",
  };
  return countryNamePt(aliases[raw.trim().toLowerCase()] ?? raw.trim());
}

export function mergeDisplaySlices(slices: Slice[], translate: (s: string) => string): Slice[] {
  const merged = new Map<string, Slice>();
  for (const slice of slices) {
    const value = translate(slice.value);
    const existing = merged.get(value);
    if (existing) {
      existing.amount += slice.amount;
      existing.pct += slice.pct;
      for (const contributor of slice.contributors) {
        const prior = existing.contributors.find((c) => c.assetId === contributor.assetId);
        if (prior) prior.amount += contributor.amount;
        else existing.contributors.push({ ...contributor });
      }
    } else
      merged.set(value, {
        ...slice,
        value,
        contributors: slice.contributors.map((c) => ({ ...c })),
      });
  }
  return [...merged.values()];
}

export function mergeDisplayDimensions(
  rows: Array<{ dimension: string; value: string; pct: number }>,
) {
  const merged = new Map<string, { dimension: string; value: string; pct: number }>();
  for (const row of rows) {
    const value =
      row.dimension === "country"
        ? exposureCountry(row.value)
        : row.dimension === "sector"
          ? exposureSector(row.value)
          : row.value;
    const key = `${row.dimension}:${value}`;
    const existing = merged.get(key);
    if (existing) existing.pct += row.pct;
    else merged.set(key, { ...row, value });
  }
  return sortExposureRows(
    [...merged.values()],
    (r) => r.pct,
    "desc",
    (r) => r.value,
  );
}

export function sortExposureRows<T>(
  rows: T[],
  value: (r: T) => SortValue,
  dir: SortDir,
  label: (r: T) => string,
): T[] {
  return [...rows].sort((a, b) => {
    const aOther = label(a).toLowerCase() === "outros";
    const bOther = label(b).toLowerCase() === "outros";
    return aOther !== bOther ? (aOther ? 1 : -1) : compareValues(value(a), value(b), dir);
  });
}

export interface ManagerSyncResult {
  ticker: string;
  ok: boolean;
  rows: number;
  weight_sum: number;
  as_of: string | null;
  error?: string;
  skipped?: boolean;
}
export function managerSyncSummary(results: ManagerSyncResult[]) {
  return {
    updated: results.filter((r) => r.ok && !r.skipped).length,
    unsupported: results.filter((r) => r.skipped).length,
    failed: results.filter((r) => !r.ok && !r.skipped).length,
  };
}
