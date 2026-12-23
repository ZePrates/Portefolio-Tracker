// Leitura da composição iShares a partir da API de produto oficial (JSON), sem
// dependências Deno para poder ser testada com o vitest do projeto.
//
// Substitui o CSV /products/<id>/fund/latest-holdings.csv, que deixou de funcionar:
// a 23/12/2026 responde HTTP 400 "Unknown site: uk" nos fundos testados. A API é a que
// alimenta a tabela da própria página e devolve uma lista por coluna, todas com
// o mesmo comprimento, incluindo o ISIN (que o CSV não trazia).

export type IsharesRow = {
  name: string;
  symbol: string | null;
  isin: string | null;
  weight: number;
  sector: string | null;
  country: string | null;
  currency: string | null;
  asset_class: string | null;
  exchange: string | null;
  mv: number | null;
};

const API = "https://www.ishares.com/varnish-api/uk-retail01-product-data/product-data/api/v2/get-product-data";

export function isharesHoldingsUrl(portfolioId: string): string {
  const q = new URLSearchParams({
    appType: "PRODUCT_PAGE",
    appSubType: "ISHARES",
    targetSite: "ishares-uk",
    locale: "en_GB",
    portfolioId,
    component: "holdings",
    userType: "individual",
  });
  return `${API}?${q}`;
}

const text = (v: unknown): string | null => {
  const s = String(v ?? "").trim();
  return s && s !== "-" ? s : null;
};

// deno-lint-ignore no-explicit-any
export function parseIsharesHoldings(body: any): { asOf: string; rows: IsharesRow[] } {
  const points = body?.componentsByNameMap?.holdings?.containersByNameMap?.all?.dataPointsByNameMap;
  const names = points?.issueName?.value;
  const weights = points?.holdingPercent?.value;
  if (!Array.isArray(names) || !Array.isArray(weights) || names.length === 0 || names.length !== weights.length)
    throw new Error("Formato da composição iShares não reconhecido");
  const dm = String(points.asOfDate?.value ?? "").match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!dm) throw new Error("Composição iShares sem data de referência");

  // Uma coluna opcional desalinhada trocaria os dados entre empresas: nesse caso fica vazia.
  const column = (key: string): unknown[] => {
    const v = points[key]?.value;
    return Array.isArray(v) && v.length === names.length ? v : [];
  };
  const ticker = column("ticker"), isin = column("isin"), sector = column("sectorName"), country = column("countryOfRisk");
  const currency = column("marketCurrencyCode"), assetClass = column("assetClass"), exchange = column("exchange"), mv = column("marketValue");

  const rows: IsharesRow[] = [];
  names.forEach((raw: unknown, i: number) => {
    const name = text(raw);
    const weight = Number(weights[i]) / 100;
    if (!name || !Number.isFinite(weight) || weight <= 0) return;
    rows.push({
      name,
      symbol: text(ticker[i]),
      isin: text(isin[i]),
      weight,
      sector: text(sector[i]),
      country: text(country[i]),
      currency: text(currency[i]),
      asset_class: text(assetClass[i]),
      exchange: text(exchange[i]),
      mv: typeof mv[i] === "number" ? (mv[i] as number) : null,
    });
  });
  return { asOf: `${dm[1]}-${dm[2]}-${dm[3]}`, rows };
}
