import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Radar } from "lucide-react";
import { Badge, Button, Card, EmptyState } from "@/components/ui-bits";
import { CLASS_LABELS } from "@/lib/portfolio-types";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { analyzeCompany, type CompanyAnalysis } from "@/lib/valuation/analyze";
import { isNum } from "@/lib/valuation/stats";
import type { CompanyData } from "@/lib/valuation/types";
import { getCompanyData, type ValuationCandidate } from "@/lib/valuation.functions";
import { ScorePill, SimpleTable, VerdictBadge, WarningsTip } from "@/components/valuation/bits";
import { money, num, signedPct } from "@/components/valuation/format";

type RowState =
  | { status: "pending" }
  | { status: "ok"; data: CompanyData; analysis: CompanyAnalysis }
  | { status: "error"; message: string };

const warningsOf = (a: CompanyAnalysis) =>
  a.flags.filter((f) => f.severity === "aviso").map((f) => f.text);

const upsideTone = (upside: number | null | undefined) =>
  (upside ?? 0) >= 0.15 ? "text-success" : (upside ?? 0) <= -0.15 ? "text-destructive" : "";

/** Chave da cache da versão leve (sem pares nem notícias), partilhada com a página. */
const liteKey = (symbol: string) => ["valuation", symbol, "lite"] as const;

/**
 * Radar de valor: avalia as ações e REITs da carteira, dois de cada vez (para
 * não sobrecarregar o Yahoo), e ordena-os pelo potencial face ao valor justo.
 */
export function PortfolioRadar({
  candidates,
  loading,
  onOpen,
}: {
  candidates: ValuationCandidate[];
  loading: boolean;
  onOpen: (symbol: string) => void;
}) {
  const fetchFn = useServerFn(getCompanyData);
  const qc = useQueryClient();
  const [started, setStarted] = useState(false);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const cancelled = useRef(false);

  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
    };
  }, []);

  const run = async () => {
    setStarted(true);
    const queue = [...new Set(candidates.map((c) => c.symbol))];
    setRows(Object.fromEntries(queue.map((s) => [s, { status: "pending" } as RowState])));
    const worker = async () => {
      while (queue.length && !cancelled.current) {
        const symbol = queue.shift()!;
        try {
          const data = await qc.fetchQuery({
            queryKey: liteKey(symbol),
            queryFn: () => fetchFn({ data: { symbol, peers: false, news: false } }),
            staleTime: 30 * 60_000,
          });
          const analysis = analyzeCompany(data);
          if (!cancelled.current)
            setRows((r) => ({ ...r, [symbol]: { status: "ok", data, analysis } }));
        } catch (e) {
          if (!cancelled.current) {
            setRows((r) => ({
              ...r,
              [symbol]: { status: "error", message: e instanceof Error ? e.message : "Sem dados." },
            }));
          }
        }
      }
    };
    await Promise.all([worker(), worker()]);
  };

  const sorted = useMemo(() => {
    const list = candidates.filter(
      (c, i, arr) => arr.findIndex((x) => x.symbol === c.symbol) === i,
    );
    const up = (c: ValuationCandidate) => {
      const r = rows[c.symbol];
      return r?.status === "ok" && isNum(r.analysis.composite.upside)
        ? r.analysis.composite.upside
        : -Infinity;
    };
    return [...list].sort((x, y) => up(y) - up(x));
  }, [candidates, rows]);

  const done = Object.values(rows).filter((r) => r.status !== "pending").length;

  if (!loading && candidates.length === 0) {
    return (
      <EmptyState
        icon={<Radar aria-hidden className="h-6 w-6 text-muted-foreground" />}
        title="Sem ações nem REITs em carteira"
        description="Pesquisa qualquer empresa acima para ver o valor justo, a saúde financeira e a qualidade da gestão."
      />
    );
  }

  return (
    <Card
      title="Radar de valor da tua carteira"
      icon={<Radar aria-hidden className="h-4 w-4 text-muted-foreground" />}
      description="Avalia todas as tuas ações e REITs com os mesmos modelos e ordena-as pelo potencial. Aqui os múltiplos usam a referência da indústria (sem pares), por isso o valor pode diferir um pouco da análise completa."
      action={
        <Button
          size="sm"
          onClick={() => void run()}
          disabled={loading || (started && done < Object.keys(rows).length)}
        >
          {started
            ? done < Object.keys(rows).length
              ? `A avaliar ${done} de ${Object.keys(rows).length}…`
              : "Avaliar de novo"
            : `Avaliar ${candidates.length} posições`}
        </Button>
      }
    >
      <ul className="divide-y divide-border md:hidden">
        {sorted.map((c) => {
          const r = rows[c.symbol];
          const ok = r?.status === "ok" ? r : null;
          const cur = ok?.data.market.currency ?? "EUR";
          return (
            <li key={c.symbol} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onOpen(c.symbol)}
                  aria-label={`Abrir a avaliação de ${c.name}`}
                  className="min-w-0 text-left"
                >
                  <span className="block text-sm font-medium underline-offset-2 hover:underline">
                    {c.name}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {c.symbol} · {CLASS_LABELS[c.class]}
                  </span>
                </button>
                {ok && (
                  <span
                    className={cn(
                      "num shrink-0 text-right text-sm font-semibold",
                      upsideTone(ok.analysis.composite.upside),
                    )}
                  >
                    {signedPct(ok.analysis.composite.upside)}
                    <span className="block text-xs font-normal text-muted-foreground">
                      potencial
                    </span>
                  </span>
                )}
                {r?.status === "pending" && <Skeleton className="h-5 w-14 shrink-0" />}
              </div>
              {ok && (
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                  <VerdictBadge verdict={ok.analysis.composite.verdict} />
                  <WarningsTip name={c.name} texts={warningsOf(ok.analysis)} />
                  <span className="num">
                    preço {money(ok.data.market.price, cur)} · justo{" "}
                    {money(ok.analysis.composite.fairValue, cur)}
                  </span>
                  <span className="num">nota {num(ok.analysis.score.total, 0)}/100</span>
                </div>
              )}
              {r?.status === "error" && (
                <p className="mt-1 text-xs text-destructive">{r.message}</p>
              )}
            </li>
          );
        })}
      </ul>
      <SimpleTable
        className="hidden md:block"
        firstColWide
        head={["Posição", "Preço", "Valor justo", "Potencial", "Veredito", "Nota", "Saúde", ""]}
        rows={sorted.map((c) => {
          const r = rows[c.symbol];
          const ok = r?.status === "ok" ? r : null;
          const cur = ok?.data.market.currency ?? "EUR";
          return [
            <span key="n" className="block max-w-56">
              <span className="block truncate font-medium">{c.name}</span>
              <span className="text-xs text-muted-foreground">
                {c.symbol} · {CLASS_LABELS[c.class]}
              </span>
            </span>,
            ok ? money(ok.data.market.price, cur) : "—",
            ok ? money(ok.analysis.composite.fairValue, cur) : r?.status === "pending" ? "…" : "—",
            ok ? (
              <span key="u" className={upsideTone(ok.analysis.composite.upside)}>
                {signedPct(ok.analysis.composite.upside)}
              </span>
            ) : (
              "—"
            ),
            ok ? (
              <span key="v" className="inline-flex items-center gap-1.5">
                <VerdictBadge verdict={ok.analysis.composite.verdict} />
                <WarningsTip name={c.name} texts={warningsOf(ok.analysis)} />
              </span>
            ) : r?.status === "error" ? (
              <span
                key="e"
                className="inline-block max-w-56 whitespace-normal text-left text-xs text-destructive"
              >
                {r.message}
              </span>
            ) : (
              "—"
            ),
            ok ? (
              <ScorePill key="s" score={ok.analysis.score.total} label={`Nota de ${c.name}`} />
            ) : (
              "—"
            ),
            ok ? num(ok.analysis.health.score.score, 0) : "—",
            <Button key="b" size="sm" variant="ghost" onClick={() => onOpen(c.symbol)}>
              Abrir
            </Button>,
          ];
        })}
      />
      {started && done === Object.keys(rows).length && (
        <p className="mt-3 text-xs text-muted-foreground">
          {
            Object.values(rows).filter(
              (r) => r.status === "ok" && r.analysis.composite.verdict === "subavaliada",
            ).length
          }{" "}
          posições abaixo do valor justo e{" "}
          {
            Object.values(rows).filter(
              (r) => r.status === "ok" && r.analysis.composite.verdict === "sobreavaliada",
            ).length
          }{" "}
          acima. <Badge tone="neutral">Estudo, não recomendação</Badge>
        </p>
      )}
    </Card>
  );
}
