import { useMemo, useState } from "react";
import { Layers } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui-bits";
import { privateExposureEUR } from "@/components/private-value";
import type { AssetExposureMeta } from "@/lib/exposure.functions";
import type { PositionInput } from "@/lib/exposure-types";
import { exposurePct } from "@/lib/exposure-display";
import { formatNumber } from "@/lib/format";
import { OVERLAP_HIGH, OVERLAP_MEDIUM, portfolioOverlap, type OverlapLevel } from "@/lib/overlap";

const LEVEL: Record<OverlapLevel, { tone: "neutral"; label: string }> = {
  high: { tone: "neutral", label: "Muito parecidos" },
  medium: { tone: "neutral", label: "Parecidos" },
  low: { tone: "neutral", label: "Baixa" },
};

/** Pares mostrados antes de "Ver todos". */
const VISIBLE = 6;

/**
 * Sobreposição entre os ETFs da carteira: que pares investem nas mesmas
 * empresas com o mesmo peso, e em quais empresas.
 */
export function EtfOverlapCard({
  positions,
  meta,
  hidden,
}: {
  positions: PositionInput[];
  meta: AssetExposureMeta[];
  hidden: boolean;
}) {
  const [all, setAll] = useState(false);
  const result = useMemo(
    () =>
      portfolioOverlap(
        positions,
        new Set(meta.filter((m) => m.holdingsStatus === "full").map((m) => m.assetId)),
      ),
    [positions, meta],
  );
  if (result.compared + result.skipped.length < 2) return null;

  const similar = result.pairs.filter((p) => p.level === "high").length;
  const relevant = result.pairs.filter((p) => p.level !== "low").length;
  const status =
    similar > 0
      ? {
          tone: "neutral" as const,
          label: `${similar} ${similar === 1 ? "par muito parecido" : "pares muito parecidos"}`,
        }
      : relevant > 0
        ? {
            tone: "neutral" as const,
            label: `${relevant} ${relevant === 1 ? "par parecido" : "pares parecidos"}`,
          }
        : { tone: "gain" as const, label: "ETFs bem diferentes entre si" };
  const shown = all ? result.pairs : result.pairs.slice(0, VISIBLE);

  return (
    <Card
      title="Sobreposição entre ETFs"
      icon={<Layers aria-hidden className="h-4 w-4 text-primary" />}
      action={<Badge tone={status.tone}>{status.label}</Badge>}
      description={`Parte de cada ETF que está nas mesmas empresas, com o mesmo peso, que o outro. Acima de ${exposurePct(OVERLAP_HIGH * 100)} («muito parecidos»), mais de metade está nas mesmas empresas; acima de ${exposurePct(OVERLAP_MEDIUM * 100)}, são «parecidos». É informação, não um erro: podes ter ambos de propósito.`}
    >
      {result.pairs.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Faltam ETFs com composição completa para comparar.
        </p>
      ) : (
        <ul className="space-y-4">
          {shown.map((p) => {
            const level = LEVEL[p.level];
            return (
              <li key={`${p.a}|${p.b}`}>
                <div className="text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0">
                      <span className="block font-medium">{p.aName}</span>
                      <span className="block font-medium">{p.bName}</span>
                    </p>
                    <span className="num shrink-0 font-medium">{exposurePct(p.overlap * 100)}</span>
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    {p.level !== "low" && <Badge tone={level.tone}>{level.label}</Badge>}
                    <span>
                      {formatNumber(p.commonCount, 0)} empresas em comum ·{" "}
                      {privateExposureEUR(p.aValue, hidden)} e{" "}
                      {privateExposureEUR(p.bValue, hidden)}
                    </span>
                  </p>
                </div>
                <div aria-hidden className="mt-2 h-2 overflow-hidden rounded-sm bg-secondary">
                  <div
                    className="h-full bg-chart-value-fill"
                    style={{ width: `${Math.min(100, p.overlap * 100)}%` }}
                  />
                </div>
                {p.level !== "low" && p.top.length > 0 && (
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Mais partilhadas:{" "}
                    {p.top
                      .slice(0, 3)
                      .map((t) => `${t.name} (${exposurePct(t.weight * 100)})`)
                      .join(", ")}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {result.pairs.length > VISIBLE && (
        <Button variant="ghost" size="sm" className="mt-3" onClick={() => setAll((v) => !v)}>
          {all ? "Ver menos" : `Ver todos os ${result.pairs.length} pares`}
        </Button>
      )}
      {result.skipped.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          Fora da comparação por terem composição incompleta: {result.skipped.join(", ")}.
        </p>
      )}
    </Card>
  );
}
