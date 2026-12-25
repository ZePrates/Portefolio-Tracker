import type { Asset } from "@/lib/portfolio-types";
import { assetCurrentValue, isOpenPosition } from "@/lib/portfolio-types";
import { formatPct } from "@/lib/format";
import { equityHolding } from "@/lib/etf-sheet";
import { issuerResolver, type HoldingIdentity } from "@/lib/holding-identity";
import type { ExposureReport } from "@/lib/exposure";
import type { PositionInput } from "@/lib/exposure-types";

export interface CompanyExposure {
  label: string;
  /** Fração do valor da carteira (0–1) atribuída a esta empresa, já somando posições diretas + peso dentro de ETFs. */
  weight: number;
}

export interface Intelligence {
  score: number;
  risks: string[];
  recommendations: string[];
  metrics: {
    /** Maior exposição económica a UMA empresa, somando posição direta + peso dentro de qualquer ETF (look-through). */
    largestCompany: number;
    /** As 5 maiores exposições a empresas, na mesma base look-through. */
    top5Companies: number;
    /** Fração da carteira cuja composição subjacente não é conhecida (ETFs sem holdings sincronizadas, ou parcialmente cobertos). */
    unknownLookThrough: number;
    topSector: number;
    topCountry: number;
    topCurrency: number;
    coverage: number;
  };
  /** Perfil de alocação por tipo de instrumento — informativo, NUNCA usado para penalizar o score (ver nota abaixo). */
  instrumentMix: Array<{ class: string; weight: number }>;
  /** As maiores exposições a empresas individuais, já com o look-through aplicado. */
  topCompanies: CompanyExposure[];
}

interface LookThroughResult {
  companies: CompanyExposure[];
  unknownWeight: number;
}

type IssuerKey = (row: HoldingIdentity) => string;
const directIdentity = (p: PositionInput): HoldingIdentity => ({
  name: p.name,
  symbol: p.ticker,
  isin: p.isin,
});

/**
 * O simulador recalcula a cada alteração do montante com as mesmas composições
 * (milhares de linhas): guardam-se os dois últimos resolvedores (antes e depois
 * da compra) e reutilizam-se enquanto as listas forem as mesmas.
 */
const resolvers: Array<{ signature: unknown[]; keyOf: IssuerKey }> = [];
function issuerKeyFor(positions: PositionInput[], isEtf: (p: PositionInput) => boolean): IssuerKey {
  const signature = positions.map((p) =>
    isEtf(p) ? p.holdings : `${p.name}|${p.ticker ?? ""}|${p.isin ?? ""}`,
  );
  const hit = resolvers.find(
    (r) =>
      r.signature.length === signature.length && r.signature.every((x, i) => x === signature[i]),
  );
  if (hit) return hit.keyOf;
  const keyOf = issuerResolver(
    positions.flatMap((p): HoldingIdentity[] =>
      isEtf(p) ? p.holdings.filter(equityHolding) : [directIdentity(p)],
    ),
  );
  resolvers.unshift({ signature, keyOf });
  resolvers.length = Math.min(resolvers.length, 2);
  return keyOf;
}

/**
 * Distribui o valor de cada posição pela empresa final, com a mesma identidade
 * da exposição por empresa (`issuerResolver`). Posições diretas (ações, REITs,
 * metais) contam como uma "empresa" só sua; um ETF reparte-se pelas ações que
 * tem. A liquidez e os derivados do ETF não são empresas, e a parte sem
 * composição conhecida entra em `unknownWeight`, nunca numa empresa ao acaso.
 * Se nenhum ETF tiver composição, cada posição conta como uma empresa.
 */
export function computeLookThrough(positions: PositionInput[], total: number): LookThroughResult {
  if (total <= 0) return { companies: [], unknownWeight: 0 };
  const active = positions.filter((p) => p.value > 0);
  const hasComposition = active.some((p) => p.class === "etf" && p.holdings.length > 0);
  const isEtf = (p: PositionInput) => p.class === "etf" && hasComposition;
  const keyOf = issuerKeyFor(active, isEtf);

  const byKey = new Map<string, CompanyExposure>();
  const add = (key: string, label: string, value: number) => {
    const existing = byKey.get(key);
    if (existing) existing.weight += value / total;
    else byKey.set(key, { label, weight: value / total });
  };
  let unknownValue = 0;
  // As posições diretas primeiro: dão à linha o nome que o utilizador lhes pôs.
  for (const p of active) if (!isEtf(p)) add(keyOf(directIdentity(p)), p.name, p.value);
  for (const p of active) {
    if (!isEtf(p)) continue;
    let knownWeight = 0;
    for (const h of p.holdings) {
      const w = Number(h.weight) || 0;
      if (w <= 0) continue;
      knownWeight += w;
      if (equityHolding(h)) add(keyOf(h), h.name || h.symbol || "Desconhecido", p.value * w);
    }
    unknownValue += p.value * Math.max(0, 1 - knownWeight);
  }

  const companies = [...byKey.values()].sort((a, b) => b.weight - a.weight);
  return { companies, unknownWeight: unknownValue / total };
}

/** Abaixo desta cobertura (ETFs, ações e REITs) avisa-se que faltam dados. */
const MIN_COVERAGE = 95;

export function portfolioIntelligence(
  assets: Asset[],
  exposure?: ExposureReport,
  positions?: PositionInput[],
): Intelligence {
  const open = assets.filter(isOpenPosition);
  const total = open.reduce((s, a) => s + assetCurrentValue(a), 0);

  // Perfil de alocação por instrumento — só descritivo, nunca penaliza o score:
  // um ETF é, por natureza, já diversificado por dentro; ter 60% em ETFs não
  // é o mesmo risco que ter 60% numa única ação. É por isso que a
  // concentração real (largestCompany) é calculada à parte, com look-through.
  const classVals = new Map<string, number>();
  for (const a of open)
    classVals.set(a.class, (classVals.get(a.class) || 0) + assetCurrentValue(a));
  const instrumentMix = [...classVals.entries()]
    .map(([cls, v]) => ({ class: cls, weight: total ? v / total : 0 }))
    .sort((a, b) => b.weight - a.weight);

  let largestCompany = 0;
  let top5Companies = 0;
  let unknownLookThrough = 0;
  let topCompanies: CompanyExposure[] = [];

  if (positions && positions.length > 0) {
    const { companies: byName, unknownWeight } = computeLookThrough(positions, total);
    // Usa-se o relatório de exposição sempre que existir: é a mesma lista da página.
    const companies: CompanyExposure[] = exposure?.companies.length
      ? exposure.companies
          .map((c) => ({ label: c.name, weight: c.pct / 100 }))
          .sort((a, b) => b.weight - a.weight)
      : byName;
    topCompanies = companies.slice(0, 8);
    largestCompany = (companies[0]?.weight ?? 0) * 100;
    top5Companies = companies.slice(0, 5).reduce((s, c) => s + c.weight, 0) * 100;
    unknownLookThrough = unknownWeight * 100;
  } else {
    // Sem dados de holdings disponíveis: recai na concentração por posição
    // direta (sem look-through) — subestima a diversificação real de
    // carteiras com ETFs, por isso o valor deve ser lido com essa reserva.
    const vals = open.map((a) => assetCurrentValue(a)).sort((a, b) => b - a);
    largestCompany = total ? ((vals[0] ?? 0) / total) * 100 : 0;
    top5Companies = total ? (vals.slice(0, 5).reduce((s, v) => s + v, 0) / total) * 100 : 0;
  }

  const metrics = {
    largestCompany,
    top5Companies,
    unknownLookThrough,
    topSector: exposure?.concentration.topSector || 0,
    topCountry: exposure?.concentration.topCountry || 0,
    topCurrency: exposure?.concentration.topCurrency || 0,
    // Sem metais nem P2P, que não têm país: contá-los dava um aviso permanente.
    coverage: exposure?.securitiesCoverage ?? 0,
  };

  const risks: string[] = [];
  const recommendations: string[] = [];
  if (open.length === 0) risks.push("Carteira sem posições abertas.");
  if (metrics.largestCompany > 10)
    risks.push(
      `Exposição a uma única empresa (contando o peso dela dentro dos ETFs) acima de ${formatPct(10, 0)} (${formatPct(metrics.largestCompany)}).`,
    );
  if (metrics.top5Companies > 30)
    risks.push(
      `As 5 maiores exposições a empresas somam ${formatPct(metrics.top5Companies)} da carteira.`,
    );
  if (positions && positions.length > 0 && metrics.unknownLookThrough > 40)
    risks.push(
      `${formatPct(metrics.unknownLookThrough)} da carteira está em ETFs sem composição suficientemente conhecida — a concentração real pode estar subestimada.`,
    );
  if (metrics.topSector > 40)
    risks.push(`Setor dominante acima de ${formatPct(40, 0)} (${formatPct(metrics.topSector)}).`);
  if (metrics.topCountry > 50)
    risks.push(`País dominante acima de ${formatPct(50, 0)} (${formatPct(metrics.topCountry)}).`);
  if (metrics.topCurrency > 70)
    risks.push(`Moeda dominante acima de ${formatPct(70, 0)} (${formatPct(metrics.topCurrency)}).`);
  if (exposure && metrics.coverage < MIN_COVERAGE)
    risks.push(`Dados de exposição incompletos: cobertura de ${formatPct(metrics.coverage)}.`);
  if (risks.length === 0)
    recommendations.push(
      "Não foi detetado um risco de concentração material pelos limites definidos.",
    );
  if (metrics.largestCompany > 10)
    recommendations.push(
      topCompanies[0]
        ? `Cada reforço em ${topCompanies[0].label} aumenta este peso (conta o direto e o que está dentro dos ETFs); compras noutras empresas ou ETFs diluem-no sem vender nada.`
        : "Cada reforço na maior posição aumenta este peso; as outras compras diluem-no sem vender nada.",
    );
  if (positions && positions.length > 0 && metrics.unknownLookThrough > 40)
    recommendations.push(
      "Atualizar a composição dos ETFs com cobertura baixa para confirmar a concentração real por empresa.",
    );
  if (metrics.topSector > 40 || metrics.topCountry > 50)
    recommendations.push(
      "Um país ou setor dominante é normal em ETFs globais. Se quiseres baixar esse peso, os próximos aportes noutros países e setores fazem-no sem vender nada.",
    );
  if (exposure && metrics.coverage < MIN_COVERAGE)
    recommendations.push(
      "Interpretar as recomendações de concentração com cautela e atualizar os dados de exposição.",
    );

  const coveragePenalty = exposure ? Math.max(0, MIN_COVERAGE - metrics.coverage) * 0.12 : 0;
  const score = Math.max(
    0,
    Math.min(
      100,
      100 -
        risks.length * 12 -
        Math.max(0, metrics.largestCompany - 10) * 0.8 -
        Math.max(0, metrics.top5Companies - 30) * 0.3 -
        coveragePenalty,
    ),
  );
  return { score, risks, recommendations, metrics, instrumentMix, topCompanies };
}
