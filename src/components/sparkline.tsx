import { formatPct } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Minigráfico em SVG (sem eixos): leve para dezenas de linhas de tabela.
 * Verde se o último fecho está acima do primeiro, vermelho se abaixo.
 */
export function Sparkline({
  values,
  width = 72,
  height = 24,
  label,
}: {
  values: readonly number[];
  width?: number;
  height?: number;
  /** Descrição para leitores de ecrã. */
  label: string;
}) {
  if (values.length < 2) {
    return <span className="text-muted-foreground">—</span>;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 2;
  const step = (width - pad * 2) / (values.length - 1);
  const points = values
    .map((v, i) => {
      const x = pad + i * step;
      const y = pad + (height - pad * 2) * (1 - (v - min) / span);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const up = values[values.length - 1]! >= values[0]!;
  return (
    <svg
      role="img"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="inline-block align-middle"
    >
      <polyline
        points={points}
        fill="none"
        stroke={up ? "var(--color-chart-gain)" : "var(--color-chart-loss)"}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Variação em % com sinal e cor; "—" sem dados. */
export function ChangePct({ value, className }: { value: number | null; className?: string }) {
  if (value == null || !Number.isFinite(value)) {
    return <span className={cn("text-muted-foreground", className)}>—</span>;
  }
  return (
    <span
      className={cn(
        "num",
        value > 0 ? "text-success" : value < 0 ? "text-destructive" : "text-muted-foreground",
        className,
      )}
    >
      {value > 0 ? "+" : ""}
      {formatPct(value)}
    </span>
  );
}
