import { Link } from "@tanstack/react-router";
import type { FireProgress } from "@/lib/fire";
import { formatMonthPt, formatPct } from "@/lib/format";
import { Card } from "@/components/ui-bits";
import { privateEUR } from "@/components/private-value";

const MARKS = [25, 50, 75] as const;

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="num mt-0.5 break-words text-base font-medium">{children}</dd>
    </div>
  );
}

export function FireCard({ progress, hidden }: { progress: FireProgress | null; hidden: boolean }) {
  const pct = progress ? Math.min(100, Math.max(0, progress.progressPct)) : 0;
  return (
    <Card
      headingLevel={2}
      title="Independência financeira"
      className="flex flex-col"
      action={
        <Link
          to="/objetivos"
          className="inline-flex min-h-11 sm:min-h-6 items-center text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          {progress ? "Ver objetivos" : "Definir objetivo"}
        </Link>
      }
    >
      {!progress ? (
        <p className="py-6 text-sm text-muted-foreground">
          Define as tuas despesas anuais para veres quanto falta para o teu número FIRE.
        </p>
      ) : (
        <div className="flex flex-1 flex-col justify-between gap-6">
          <div>
            <p className="num font-display text-4xl font-semibold lg:text-hero">
              {formatPct(progress.progressPct, 1)}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              de <span className="num">{privateEUR(progress.fireNumber, hidden)}</span>
            </p>

            <div className="relative mt-4">
              <div
                role="progressbar"
                aria-label="Progresso FIRE"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(pct)}
                className="h-3 overflow-hidden rounded-full bg-foreground/10"
              >
                <div
                  className="bar-grow h-full rounded-full bg-chart-value-fill"
                  style={{ width: `${pct}%` }}
                />
              </div>
              {MARKS.map((m) => (
                <span
                  key={m}
                  aria-hidden
                  className="absolute top-0 h-3 w-0.5 bg-card"
                  style={{ left: `${m}%` }}
                />
              ))}
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border pt-4">
            <Metric label="Falta">{privateEUR(progress.remaining, hidden)}</Metric>
            {progress.fireMonth && (
              <Metric label="Data estimada">{formatMonthPt(progress.fireMonth)}</Metric>
            )}
            <Metric label="Despesas cobertas por dividendos">
              {formatPct(progress.passiveCoveragePct, 1)}
            </Metric>
          </dl>
        </div>
      )}
    </Card>
  );
}
