import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Tooltip, Treemap } from "recharts";
import { Card } from "@/components/ui-bits";
import { ChartFrame } from "@/components/chart-kit";
import { getPriceTrends } from "@/lib/price-history.functions";
import { heatmapTiles, type HeatPeriod, type HeatTile } from "@/lib/price-history";
import { assetCurrentValue, CLASS_LABELS, isOpenPosition, type Asset } from "@/lib/portfolio-types";
import { formatPct } from "@/lib/format";
import { privateEUR } from "@/components/private-value";
import { cn } from "@/lib/utils";

const PERIODS: { key: HeatPeriod; label: string }[] = [
  { key: "1D", label: "Dia" },
  { key: "1S", label: "Semana" },
  { key: "1M", label: "Mês" },
];

/** Cor do retângulo: verde/vermelho mais intensos quanto maior a variação. */
function tileFill(t: HeatTile): string {
  if (t.change == null) return "var(--color-muted)";
  const pct = Math.round(25 + Math.abs(t.intensity) * 65);
  const base = t.intensity >= 0 ? "var(--color-success)" : "var(--color-destructive)";
  return `color-mix(in oklab, ${base} ${pct}%, var(--color-card))`;
}

const signed = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${formatPct(v)}`);

interface TileProps extends Partial<HeatTile> {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  depth?: number;
}

function Tile(props: TileProps) {
  const { x = 0, y = 0, width = 0, height = 0, depth } = props;
  if (depth !== 1 || !props.id) return null;
  const tile = props as HeatTile;
  const showLabel = width > 44 && height > 26;
  const showChange = width > 44 && height > 42;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        fill={tileFill(tile)}
        stroke="var(--color-card)"
        strokeWidth={2}
        rx={4}
      />
      {showLabel && (
        <text
          x={x + width / 2}
          y={y + height / 2 + (showChange ? -4 : 4)}
          textAnchor="middle"
          fontSize={Math.min(14, Math.max(10, width / 7))}
          fontWeight={600}
          fill="var(--color-foreground)"
        >
          {tile.label.length > width / 8
            ? `${tile.label.slice(0, Math.floor(width / 8))}…`
            : tile.label}
        </text>
      )}
      {showChange && (
        <text
          x={x + width / 2}
          y={y + height / 2 + 12}
          textAnchor="middle"
          fontSize={11}
          fill="var(--color-foreground)"
        >
          {signed(tile.change)}
        </text>
      )}
    </g>
  );
}

function TileTooltip({
  active,
  payload,
  hidden,
}: {
  active?: boolean;
  payload?: Array<{ payload?: HeatTile }>;
  hidden: boolean;
}) {
  const t = active ? payload?.[0]?.payload : undefined;
  if (!t?.id) return null;
  return (
    <div className="min-w-40 rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg">
      <p className="font-medium">{t.name}</p>
      <p className="text-muted-foreground">
        {CLASS_LABELS[t.assetClass as keyof typeof CLASS_LABELS] ?? t.assetClass}
      </p>
      <p className="num mt-1">Variação: {signed(t.change)}</p>
      <p className="num">
        Valor: {privateEUR(t.value, hidden)} · {formatPct(t.weight)} da carteira
      </p>
    </div>
  );
}

/**
 * Mapa de calor da carteira: cada posição é um retângulo com área
 * proporcional ao valor e cor pela variação do preço no período.
 */
export function HeatmapCard({ assets, hidden }: { assets: Asset[]; hidden: boolean }) {
  const [period, setPeriod] = useState<HeatPeriod>("1D");
  const trendsFn = useServerFn(getPriceTrends);
  const { data: trends, isLoading } = useQuery({
    queryKey: ["price-trends"],
    queryFn: () => trendsFn(),
    staleTime: 10 * 60 * 1000,
  });

  const { tiles, missing } = useMemo(
    () =>
      heatmapTiles(
        assets.filter(isOpenPosition).map((a) => ({
          id: a.id,
          name: a.name,
          ticker: a.ticker,
          assetClass: a.class,
          value: assetCurrentValue(a),
        })),
        trends ?? {},
        period,
      ),
    [assets, trends, period],
  );

  const up = tiles.filter((t) => (t.change ?? 0) > 0).length;
  const down = tiles.filter((t) => (t.change ?? 0) < 0).length;

  return (
    <Card
      title="Mapa de calor"
      description="Área = peso na carteira; cor = variação do preço (na moeda da cotação)."
      action={
        <div className="flex gap-1" role="group" aria-label="Período do mapa de calor">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setPeriod(p.key)}
              aria-pressed={period === p.key}
              className={cn(
                "rounded-md px-2 py-1 text-xs font-medium transition-colors",
                period === p.key
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted",
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      }
    >
      <ChartFrame
        label={`Mapa de calor: ${up} posições a subir e ${down} a descer no período.`}
        height={320}
        loading={isLoading}
        empty={tiles.length === 0}
        emptyLabel="Ainda sem fechos guardados. Ficam disponíveis depois da primeira sincronização (ao abrir a app)."
      >
        <Treemap
          data={tiles}
          dataKey="value"
          nameKey="name"
          isAnimationActive={false}
          content={<Tile />}
        >
          <Tooltip content={<TileTooltip hidden={hidden} />} />
        </Treemap>
      </ChartFrame>
      <p className="mt-2 text-xs text-muted-foreground">
        {up} a subir · {down} a descer
        {missing > 0 ? ` · ${missing} sem cotação (ex.: P2P) não aparecem` : ""}
      </p>
    </Card>
  );
}
